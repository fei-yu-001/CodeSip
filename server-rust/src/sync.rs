use crate::{
    db,
    error::{ApiError, Result, string},
};
use rusqlite::{Connection, OptionalExtension, params, params_from_iter};
use serde_json::{Value, json};
use std::{collections::HashSet, sync::OnceLock};

const ASSET_CHECK_CHUNK_SIZE: usize = 500;

fn asset_check_query_sql(chunk_len: usize) -> String {
    let mut sql = String::with_capacity(
        "SELECT asset_hash FROM server_assets WHERE user_id = ? AND asset_hash IN ()".len()
            + chunk_len.saturating_mul(2),
    );
    sql.push_str("SELECT asset_hash FROM server_assets WHERE user_id = ? AND asset_hash IN (");
    for i in 0..chunk_len {
        if i > 0 {
            sql.push(',');
        }
        sql.push('?');
    }
    sql.push(')');
    sql
}

fn full_asset_check_query_sql() -> &'static str {
    static SQL: OnceLock<String> = OnceLock::new();
    SQL.get_or_init(|| asset_check_query_sql(ASSET_CHECK_CHUNK_SIZE))
}
pub fn register_device(db: &Connection, uid: &str, input: &Value) -> Result<String> {
    let device = input["device_id"]
        .as_str()
        .filter(|s| !s.is_empty())
        .unwrap_or("unknown-device");
    let name = input["device_name"]
        .as_str()
        .filter(|s| !s.is_empty())
        .unwrap_or("My Device");
    let platform = input["platform"]
        .as_str()
        .filter(|s| !s.is_empty())
        .unwrap_or("web");
    let tx = db::transaction(db)?;
    tx.execute("INSERT INTO user_secrets(user_id,device_secret) VALUES(?,?) ON CONFLICT(user_id) DO NOTHING",params![uid,hex::encode(db::random(32))])?;
    let secret = tx.query_row(
        "SELECT device_secret FROM user_secrets WHERE user_id=?",
        [uid],
        |r| r.get(0),
    )?;
    tx.execute("INSERT INTO user_devices(device_id,user_id,device_name,platform,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(user_id,device_id) DO UPDATE SET device_name=excluded.device_name,platform=excluded.platform,updated_at=excluded.updated_at",params![device,uid,name,platform,db::now()])?;
    tx.commit()?;
    Ok(secret)
}
pub fn changes(db: &Connection, uid: &str, since: i64, limit: i64) -> Result<Value> {
    let tx = db.unchecked_transaction()?;
    let latest: i64 = tx.query_row(
        "SELECT coalesce(max(seq),0) FROM server_changelog WHERE user_id=?",
        [uid],
        |r| r.get(0),
    )?;
    let limit = limit.clamp(1, 500) as usize;
    let mut items:Vec<Value>=tx.prepare("SELECT c.seq,c.note_id,c.file_path,c.content_hash,c.device_id,c.device_name,c.is_deleted,c.updated_at,n.content FROM server_changelog c LEFT JOIN server_notes n ON n.user_id=c.user_id AND n.note_id=c.note_id WHERE c.user_id=? AND c.seq>? ORDER BY c.seq ASC LIMIT ?")?.query_map(params![uid,since,(limit+1) as i64],|r|{
        let deleted=r.get::<_,i64>(6)?;
        let mut value=json!({"server_seq":r.get::<_,i64>(0)?,"note_id":r.get::<_,String>(1)?,"file_path":r.get::<_,String>(2)?,"content_hash":r.get::<_,String>(3)?,"device_id":r.get::<_,String>(4)?,"device_name":r.get::<_,String>(5)?,"is_deleted":deleted,"updated_at":r.get::<_,i64>(7)?});
        if deleted==0&& let Some(content)=r.get::<_,Option<String>>(8)? {value["content"]=json!(content);}
        Ok(value)
    })?.collect::<rusqlite::Result<_>>()?;
    let more = items.len() > limit;
    items.truncate(limit);
    tx.commit()?;
    Ok(json!({"items":items,"latest_seq":latest,"has_more":more}))
}
fn check_assets_counted(db: &Connection, uid: &str, input: &Value) -> Result<(Value, usize)> {
    let Some(hashes) = input["hashes"].as_array() else {
        return Ok((json!({"missing_hashes":[],"upload_urls":{}}), 0));
    };
    if hashes.is_empty() {
        return Ok((json!({"missing_hashes":[],"upload_urls":{}}), 0));
    }
    let mut validated = Vec::with_capacity(hashes.len());
    for h in hashes {
        validated.push(
            h.as_str()
                .ok_or_else(|| ApiError::new(400, "资产标识无效"))?,
        );
    }

    let mut seen = HashSet::with_capacity(validated.len());
    let unique: Vec<&str> = validated
        .iter()
        .copied()
        .filter(|h| seen.insert(*h))
        .collect();

    let mut existing = HashSet::with_capacity(unique.len());
    let mut query_count = 0usize;
    for chunk in unique.chunks(ASSET_CHECK_CHUNK_SIZE) {
        query_count += 1;
        let params = params_from_iter(std::iter::once(uid).chain(chunk.iter().copied()));
        if chunk.len() == ASSET_CHECK_CHUNK_SIZE {
            let mut stmt = db.prepare_cached(full_asset_check_query_sql())?;
            let mut rows = stmt.query(params)?;
            while let Some(row) = rows.next()? {
                existing.insert(row.get::<_, String>(0)?);
            }
        } else {
            let sql = asset_check_query_sql(chunk.len());
            let mut stmt = db.prepare(&sql)?;
            let mut rows = stmt.query(params)?;
            while let Some(row) = rows.next()? {
                existing.insert(row.get::<_, String>(0)?);
            }
        }
    }

    let mut missing = Vec::new();
    let mut urls = serde_json::Map::new();
    for h in validated {
        if !existing.contains(h) {
            missing.push(h);
            urls.entry(h).or_insert_with(|| {
                json!(format!(
                    "/api/v1/assets/upload?hash={}",
                    url::form_urlencoded::byte_serialize(h.as_bytes()).collect::<String>()
                ))
            });
        }
    }
    Ok((
        json!({"missing_hashes":missing,"upload_urls":urls}),
        query_count,
    ))
}

pub fn check_assets(db: &Connection, uid: &str, input: &Value) -> Result<Value> {
    Ok(check_assets_counted(db, uid, input)?.0)
}
pub fn save_asset(db: &Connection, uid: &str, hash: &str, bytes: &[u8]) -> Result<Value> {
    if db::digest(bytes) != hash {
        return Err(ApiError::new(400, "资产内容校验失败"));
    }
    db.execute("INSERT INTO server_assets(asset_hash,user_id,byte_size,content,created_at) VALUES(?,?,?,?,?) ON CONFLICT(user_id,asset_hash) DO NOTHING",params![hash,uid,bytes.len() as i64,bytes,db::now()])?;
    Ok(json!({"ok":true,"hash":hash}))
}
pub fn asset(db: &Connection, uid: &str, hash: &str) -> Result<Vec<u8>> {
    db.query_row(
        "SELECT content FROM server_assets WHERE user_id=? AND asset_hash=?",
        params![uid, hash],
        |r| r.get(0),
    )
    .optional()?
    .ok_or_else(|| ApiError::new(404, "资产不存在"))
}
pub fn push(db: &Connection, uid: &str, input: &Value) -> Result<Value> {
    let device = string(input, "device_id")?;
    if device.is_empty() {
        return Err(ApiError::new(400, "请求数据格式不正确"));
    }
    let notes = input["notes"]
        .as_array()
        .ok_or_else(|| ApiError::new(400, "请求数据格式不正确"))?;
    let tx = db::transaction(db)?;
    let name: String = tx
        .query_row(
            "SELECT device_name FROM user_devices WHERE user_id=? AND device_id=?",
            params![uid, device],
            |r| r.get(0),
        )
        .optional()?
        .unwrap_or_else(|| device.into());
    let mut results = Vec::new();
    {
        let mut changelog = tx.prepare_cached(
            "INSERT INTO server_changelog(user_id,note_id,file_path,content_hash,device_id,device_name,is_deleted,updated_at) VALUES(?,?,?,?,?,?,?,?)",
        )?;
        let mut server_notes = tx.prepare_cached(
            "INSERT INTO server_notes(note_id,user_id,file_path,content_hash,content,is_deleted,server_seq,updated_at) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(user_id,note_id) DO UPDATE SET file_path=excluded.file_path,content_hash=excluded.content_hash,content=excluded.content,is_deleted=excluded.is_deleted,server_seq=excluded.server_seq,updated_at=excluded.updated_at",
        )?;
        for note in notes {
            let id = string(note, "note_id")?;
            let path = string(note, "file_path")?;
            let deleted = note["is_deleted"].as_i64().unwrap_or(0) != 0;
            let content = if deleted {
                note["content"].as_str().unwrap_or("")
            } else {
                string(note, "content")?
            };
            let hash = if deleted {
                String::new()
            } else {
                db::digest(content)
            };
            let time = note["updated_at"]
                .as_i64()
                .filter(|n| *n != 0)
                .unwrap_or_else(db::now);
            changelog.execute(params![uid, id, path, hash, device, name, deleted, time])?;
            let seq = tx.last_insert_rowid();
            server_notes.execute(params![id, uid, path, hash, content, deleted, seq, time])?;
            results.push(json!({"note_id":id,"server_seq":seq}));
        }
    }
    tx.commit()?;
    Ok(json!({"results":results}))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn asset_check_preserves_input_semantics() {
        let pool = db::Pool::open(":memory:").unwrap();
        let db = pool.get();
        db.execute(
            "INSERT INTO users VALUES('owner','owner@example.test','unused')",
            [],
        )
        .unwrap();
        db.execute(
            "INSERT INTO users VALUES('other','other@example.test','unused')",
            [],
        )
        .unwrap();
        db.execute(
            "INSERT INTO server_assets(asset_hash,user_id,byte_size,content,created_at) VALUES(?,?,?,?,?)",
            params!["present", "owner", 1, b"x", 1],
        )
        .unwrap();

        let result = check_assets(
            &db,
            "owner",
            &json!({"hashes":["present","missing","present","odd/hash","missing"]}),
        )
        .unwrap();
        assert_eq!(
            result["missing_hashes"],
            json!(["missing", "odd/hash", "missing"])
        );
        assert_eq!(
            result["upload_urls"]["odd/hash"],
            "/api/v1/assets/upload?hash=odd%2Fhash"
        );
        let other = check_assets(&db, "other", &json!({"hashes":["present"]})).unwrap();
        assert_eq!(other["missing_hashes"], json!(["present"]));
        assert_eq!(
            check_assets(&db, "owner", &json!({"hashes":"invalid"})).unwrap(),
            json!({"missing_hashes":[],"upload_urls":{}})
        );
        assert_eq!(
            check_assets(&db, "owner", &json!({"hashes":[42]}))
                .unwrap_err()
                .0,
            400
        );
    }

    #[test]
    fn asset_check_batches_chunks_deduplicates_and_bounds_queries() {
        let pool = db::Pool::open(":memory:").unwrap();
        let db = pool.get();
        db.execute(
            "INSERT INTO users VALUES('owner','owner@example.test','unused')",
            [],
        )
        .unwrap();
        db.execute(
            "INSERT INTO users VALUES('other','other@example.test','unused')",
            [],
        )
        .unwrap();

        // Seed 650 present hashes for owner and 100 hashes owned only by other.
        for i in 0..650 {
            let hash = format!("hash-{i:04}");
            db.execute(
                "INSERT INTO server_assets(asset_hash,user_id,byte_size,content,created_at) VALUES(?,?,?,?,?)",
                params![hash, "owner", 1, b"x", 1],
            )
            .unwrap();
        }
        for i in 650..750 {
            let hash = format!("hash-{i:04}");
            db.execute(
                "INSERT INTO server_assets(asset_hash,user_id,byte_size,content,created_at) VALUES(?,?,?,?,?)",
                params![hash, "other", 1, b"x", 1],
            )
            .unwrap();
        }

        // Empty / missing / non-array execute zero queries.
        assert_eq!(check_assets_counted(&db, "owner", &json!({})).unwrap().1, 0);
        assert_eq!(
            check_assets_counted(&db, "owner", &json!({"hashes": []}))
                .unwrap()
                .1,
            0
        );
        assert_eq!(
            check_assets_counted(&db, "owner", &json!({"hashes": "nope"}))
                .unwrap()
                .1,
            0
        );

        // Non-string entry anywhere in array fails validation with HTTP 400 up front.
        let err =
            check_assets_counted(&db, "owner", &json!({"hashes": ["hash-0000", 123]})).unwrap_err();
        assert_eq!(err.0, 400);

        // 1,250 input hashes containing 1,050 unique hashes (3 chunks: 500 + 500 + 50)
        // with duplicates and mixed present/missing/other-user items.
        let mut input_hashes = Vec::new();
        let mut expected_missing = Vec::new();
        for i in 0..1050 {
            let hash = if i == 900 {
                "odd/missing+hash".to_string()
            } else {
                format!("hash-{i:04}")
            };
            input_hashes.push(hash.clone());
            if i >= 650 {
                expected_missing.push(hash.clone());
            }
            if i < 200 {
                // Add duplicates of both present and missing items at the end later.
                input_hashes.push(hash.clone());
                if i >= 650 {
                    expected_missing.push(hash);
                }
            }
        }
        // Append duplicate missing entries to verify duplicate retention & exact order.
        input_hashes.push("hash-0700".to_string());
        expected_missing.push("hash-0700".to_string());
        input_hashes.push("odd/missing+hash".to_string());
        expected_missing.push("odd/missing+hash".to_string());

        let (result, queries) =
            check_assets_counted(&db, "owner", &json!({"hashes": input_hashes})).unwrap();
        assert_eq!(queries, 3);
        assert_eq!(result["missing_hashes"], json!(expected_missing));
        assert_eq!(
            result["upload_urls"]["odd/missing+hash"],
            "/api/v1/assets/upload?hash=odd%2Fmissing%2Bhash"
        );
        // Hash owned only by 'other' must be reported missing for 'owner'.
        assert!(
            result["missing_hashes"]
                .as_array()
                .unwrap()
                .contains(&json!("hash-0650"))
        );

        // Boundary sizes: 500 -> 1 query, 501 -> 2 queries, 2,000 -> 4 queries.
        let exact_500: Vec<String> = (0..500).map(|i| format!("hash-{i:04}")).collect();
        let (res_500, q_500) =
            check_assets_counted(&db, "owner", &json!({"hashes": exact_500})).unwrap();
        assert_eq!(q_500, 1);
        assert_eq!(res_500["missing_hashes"], json!([]));

        let exact_501: Vec<String> = (0..501).map(|i| format!("hash-{i:04}")).collect();
        let (_, q_501) = check_assets_counted(&db, "owner", &json!({"hashes": exact_501})).unwrap();
        assert_eq!(q_501, 2);

        let batch_2000: Vec<String> = (0..2000).map(|i| format!("hash-{i:04}")).collect();
        let (res_2000, q_2000) =
            check_assets_counted(&db, "owner", &json!({"hashes": batch_2000})).unwrap();
        assert_eq!(q_2000, 4);
        assert_eq!(res_2000["missing_hashes"].as_array().unwrap().len(), 1350);
    }
}
