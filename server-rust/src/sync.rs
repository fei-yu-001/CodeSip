use crate::{
    db,
    error::{ApiError, Result, string},
    files,
};
use rusqlite::{Connection, OptionalExtension, params};
use serde_json::{Value, json};

pub const MAX_SYNC_BATCH: usize = 100;
pub const MAX_NOTE_BYTES: usize = 2 * 1024 * 1024;
pub const MAX_USER_ASSETS: i64 = files::MAX_FILES as i64;
pub const MAX_USER_NOTES: i64 = 10_000;
pub const MAX_USER_CHANGELOG: i64 = 20_000;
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
pub fn check_assets(db: &Connection, uid: &str, input: &Value) -> Result<Value> {
    let mut missing = Vec::new();
    let mut urls = serde_json::Map::new();
    if let Some(hashes) = input["hashes"].as_array() {
        for h in hashes {
            let h = h
                .as_str()
                .ok_or_else(|| ApiError::new(400, "资产标识无效"))?;
            if db
                .query_row(
                    "SELECT 1 FROM server_assets WHERE user_id=? AND asset_hash=?",
                    params![uid, h],
                    |r| r.get::<_, i64>(0),
                )
                .optional()?
                .is_none()
            {
                missing.push(h);
                urls.insert(
                    h.into(),
                    json!(format!(
                        "/api/v1/assets/upload?hash={}",
                        url::form_urlencoded::byte_serialize(h.as_bytes()).collect::<String>()
                    )),
                );
            }
        }
    }
    Ok(json!({"missing_hashes":missing,"upload_urls":urls}))
}
pub fn save_asset(db: &Connection, uid: &str, hash: &str, bytes: &[u8]) -> Result<Value> {
    if bytes.len() > files::MAX_FILE {
        return Err(ApiError::new(413, "单个资产不得超过 8 MB"));
    }
    if db::digest(bytes) != hash {
        return Err(ApiError::new(400, "资产内容校验失败"));
    }
    let tx = db::transaction(db)?;
    let exists = tx
        .query_row(
            "SELECT 1 FROM server_assets WHERE user_id=? AND asset_hash=?",
            params![uid, hash],
            |r| r.get::<_, i64>(0),
        )
        .optional()?
        .is_some();
    if exists {
        tx.commit()?;
        return Ok(json!({"ok":true,"hash":hash}));
    }
    let asset_count: i64 = tx.query_row(
        "SELECT count(*) FROM server_assets WHERE user_id=?",
        [uid],
        |r| r.get(0),
    )?;
    if asset_count >= MAX_USER_ASSETS {
        return Err(ApiError::new(413, "账号同步资产数量已达上限"));
    }
    let used_bytes = db::user_storage_bytes(&tx, uid)?;
    if used_bytes.saturating_add(bytes.len() as i64) > db::MAX_ACCOUNT_STORAGE {
        return Err(ApiError::new(
            413,
            "账号存储已达 512 MB，请删除不再需要的副本",
        ));
    }
    tx.execute(
        "INSERT INTO server_assets(asset_hash,user_id,byte_size,content,created_at) VALUES(?,?,?,?,?)",
        params![hash, uid, bytes.len() as i64, bytes, db::now()],
    )?;
    tx.commit()?;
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
    if notes.len() > MAX_SYNC_BATCH {
        return Err(ApiError::new(413, "单次同步最多 100 篇笔记"));
    }
    let mut normalized = Vec::with_capacity(notes.len());
    for note in notes {
        let id = string(note, "note_id")?;
        if id.is_empty() || id.len() > 255 {
            return Err(ApiError::new(400, "请求数据格式不正确"));
        }
        let path = files::clean_path(string(note, "file_path")?)?;
        let deleted = note["is_deleted"].as_i64().unwrap_or(0) != 0;
        let content = if deleted {
            ""
        } else {
            let text = string(note, "content")?;
            if text.len() > MAX_NOTE_BYTES {
                return Err(ApiError::new(413, "单篇笔记不得超过 2 MB"));
            }
            text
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
        normalized.push((id, path, deleted, content, hash, time));
    }
    let tx = db::transaction(db)?;
    let name: String = tx
        .query_row(
            "SELECT device_name FROM user_devices WHERE user_id=? AND device_id=?",
            params![uid, device],
            |r| r.get(0),
        )
        .optional()?
        .unwrap_or_else(|| device.into());
    let mut used_bytes = db::user_storage_bytes(&tx, uid)?;
    let mut note_count: i64 = tx.query_row(
        "SELECT count(*) FROM server_notes WHERE user_id=?",
        [uid],
        |r| r.get(0),
    )?;
    let mut results = Vec::with_capacity(normalized.len());
    {
        let mut existing_note = tx.prepare_cached(
            "SELECT length(CAST(content AS BLOB)) FROM server_notes WHERE user_id=? AND note_id=?",
        )?;
        let mut changelog = tx.prepare_cached(
            "INSERT INTO server_changelog(user_id,note_id,file_path,content_hash,device_id,device_name,is_deleted,updated_at) VALUES(?,?,?,?,?,?,?,?)",
        )?;
        let mut server_notes = tx.prepare_cached(
            "INSERT INTO server_notes(note_id,user_id,file_path,content_hash,content,is_deleted,server_seq,updated_at) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(user_id,note_id) DO UPDATE SET file_path=excluded.file_path,content_hash=excluded.content_hash,content=excluded.content,is_deleted=excluded.is_deleted,server_seq=excluded.server_seq,updated_at=excluded.updated_at",
        )?;
        for (id, path, deleted, content, hash, time) in &normalized {
            let existing: Option<i64> = existing_note
                .query_row(params![uid, id], |r| r.get(0))
                .optional()?;
            let is_new = existing.is_none();
            let old_bytes = existing.unwrap_or(0);
            if is_new && note_count + 1 > MAX_USER_NOTES {
                return Err(ApiError::new(413, "账号同步笔记数量已达上限"));
            }
            let new_bytes = content.len() as i64;
            let next_used = used_bytes
                .saturating_sub(old_bytes)
                .saturating_add(new_bytes);
            if new_bytes > old_bytes && next_used > db::MAX_ACCOUNT_STORAGE {
                return Err(ApiError::new(
                    413,
                    "账号存储已达 512 MB，请删除不再需要的副本",
                ));
            }
            changelog.execute(params![uid, id, path, hash, device, name, deleted, time])?;
            let seq = tx.last_insert_rowid();
            server_notes.execute(params![id, uid, path, hash, content, deleted, seq, time])?;
            used_bytes = next_used;
            if is_new {
                note_count += 1;
            }
            results.push(json!({"note_id":id,"server_seq":seq}));
        }
    }
    if let Some(cutoff) = tx
        .query_row(
            "SELECT seq FROM server_changelog WHERE user_id=? ORDER BY seq DESC LIMIT 1 OFFSET ?",
            params![uid, MAX_USER_CHANGELOG],
            |r| r.get::<_, i64>(0),
        )
        .optional()?
    {
        tx.execute(
            "DELETE FROM server_changelog WHERE user_id=? AND seq<=?",
            params![uid, cutoff],
        )?;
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

    fn setup_user(db: &Connection, uid: &str) {
        db.execute(
            "INSERT INTO users VALUES(?,?,?)",
            params![uid, format!("{uid}@example.test"), "unused"],
        )
        .unwrap();
    }

    #[test]
    fn asset_upload_enforces_item_size_quota_and_duplicate_idempotency() {
        let pool = db::Pool::open(":memory:").unwrap();
        let db = pool.get();
        setup_user(&db, "owner");
        setup_user(&db, "other");

        // Per-asset 8 MiB cap
        let oversized = vec![b'a'; files::MAX_FILE + 1];
        let oversized_hash = db::digest(&oversized);
        assert_eq!(
            save_asset(&db, "owner", &oversized_hash, &oversized)
                .unwrap_err()
                .0,
            413
        );

        // Seed existing storage close to 512 MiB (leaving 100 bytes free)
        let seed_bytes = db::MAX_ACCOUNT_STORAGE - 100;
        db.execute(
            "INSERT INTO server_assets(asset_hash,user_id,byte_size,content,created_at) VALUES(?,?,?,?,?)",
            params!["seed-asset", "owner", seed_bytes, b"x", 1],
        )
        .unwrap();

        // 100-byte asset fits exactly at 512 MiB
        let exact = vec![b'b'; 100];
        let exact_hash = db::digest(&exact);
        assert_eq!(
            save_asset(&db, "owner", &exact_hash, &exact).unwrap(),
            json!({"ok":true,"hash":exact_hash})
        );
        assert_eq!(
            db::user_storage_bytes(&db, "owner").unwrap(),
            db::MAX_ACCOUNT_STORAGE
        );

        // Re-uploading the same hash at full quota remains idempotent (HTTP 200)
        assert_eq!(
            save_asset(&db, "owner", &exact_hash, &exact).unwrap(),
            json!({"ok":true,"hash":exact_hash})
        );

        // Any new distinct asset exceeds 512 MiB -> 413
        let extra = b"z";
        let extra_hash = db::digest(extra);
        assert_eq!(
            save_asset(&db, "owner", &extra_hash, extra).unwrap_err().0,
            413
        );

        // Another user has an independent quota
        assert_eq!(
            save_asset(&db, "other", &extra_hash, extra).unwrap(),
            json!({"ok":true,"hash":extra_hash})
        );
    }

    #[test]
    fn shared_quota_counts_files_assets_and_notes_together() {
        let pool = db::Pool::open(":memory:").unwrap();
        let db = pool.get();
        setup_user(&db, "owner");

        // Create a library with a large file accounting for 512 MiB - 50 bytes
        db.execute(
            "INSERT INTO libraries VALUES('lib1','owner','Notes','notes',0,'now')",
            [],
        )
        .unwrap();
        db.execute(
            "INSERT INTO files VALUES('lib1','big.bin','h',?,0,'application/octet-stream',x'00')",
            params![db::MAX_ACCOUNT_STORAGE - 50],
        )
        .unwrap();

        // Pushing a 40-byte note succeeds (10 bytes remaining)
        push(
            &db,
            "owner",
            &json!({
                "device_id": "dev1",
                "notes": [{"note_id": "n1", "file_path": "a.md", "content": "a".repeat(40)}]
            }),
        )
        .unwrap();

        // Uploading a 20-byte asset exceeds cumulative 512 MiB -> 413
        let asset_bytes = vec![b'x'; 20];
        let asset_hash = db::digest(&asset_bytes);
        assert_eq!(
            save_asset(&db, "owner", &asset_hash, &asset_bytes)
                .unwrap_err()
                .0,
            413
        );

        // Uploading a 10-byte asset fits exactly at 512 MiB
        let small_asset = vec![b'y'; 10];
        let small_hash = db::digest(&small_asset);
        save_asset(&db, "owner", &small_hash, &small_asset).unwrap();

        // Library put_inner also enforces the shared 512 MiB quota -> 413
        let tx = db::transaction(&db).unwrap();
        let err = db::put_inner(
            &tx,
            "lib1",
            &[files::ImportedFile {
                path: "extra.md".into(),
                bytes: b"one more byte".to_vec(),
            }],
            &[],
            0,
        )
        .unwrap_err();
        assert_eq!(err.0, 413);
        drop(tx);
    }

    #[test]
    fn push_enforces_net_delta_tombstone_clearing_path_validation_and_caps() {
        let pool = db::Pool::open(":memory:").unwrap();
        let db = pool.get();
        setup_user(&db, "owner");

        // Invalid file_path rejected with 400
        for bad_path in ["../escape.md", "/abs.md", "dir\\file.md", "a//b.md", ""] {
            assert_eq!(
                push(
                    &db,
                    "owner",
                    &json!({
                        "device_id": "dev1",
                        "notes": [{"note_id": "n1", "file_path": bad_path, "content": "ok"}]
                    })
                )
                .unwrap_err()
                .0,
                400,
                "expected 400 for path {bad_path:?}"
            );
        }

        // Batch cap > 100 rejected with 413
        let too_many: Vec<Value> = (0..=MAX_SYNC_BATCH)
            .map(|i| json!({"note_id": format!("n{i}"), "file_path": format!("f{i}.md"), "content": "x"}))
            .collect();
        assert_eq!(
            push(&db, "owner", &json!({"device_id": "dev1", "notes": too_many}))
                .unwrap_err()
                .0,
            413
        );

        // Per-note 2 MiB cap rejected with 413
        let oversized_note = "a".repeat(MAX_NOTE_BYTES + 1);
        assert_eq!(
            push(
                &db,
                "owner",
                &json!({
                    "device_id": "dev1",
                    "notes": [{"note_id": "big", "file_path": "big.md", "content": oversized_note}]
                })
            )
            .unwrap_err()
            .0,
            413
        );

        // Seed 512 MiB - 100 bytes in server_assets, then push an 80-byte note
        db.execute(
            "INSERT INTO server_assets(asset_hash,user_id,byte_size,content,created_at) VALUES(?,?,?,?,?)",
            params!["seed", "owner", db::MAX_ACCOUNT_STORAGE - 100, b"x", 1],
        )
        .unwrap();
        push(
            &db,
            "owner",
            &json!({
                "device_id": "dev1",
                "notes": [{"note_id": "n1", "file_path": "note.md", "content": "a".repeat(80)}]
            }),
        )
        .unwrap();

        // Updating n1 from 80 bytes to 100 bytes (+20 delta) succeeds at exact 512 MiB
        push(
            &db,
            "owner",
            &json!({
                "device_id": "dev1",
                "notes": [{"note_id": "n1", "file_path": "note.md", "content": "b".repeat(100)}]
            }),
        )
        .unwrap();

        // Updating n1 to 101 bytes (+1 over quota) fails with 413
        assert_eq!(
            push(
                &db,
                "owner",
                &json!({
                    "device_id": "dev1",
                    "notes": [{"note_id": "n1", "file_path": "note.md", "content": "c".repeat(101)}]
                })
            )
            .unwrap_err()
            .0,
            413
        );

        // Deleting n1 (is_deleted = 1) even with non-empty payload clears stored content and reclaims 100 bytes
        push(
            &db,
            "owner",
            &json!({
                "device_id": "dev1",
                "notes": [{"note_id": "n1", "file_path": "note.md", "content": "should be cleared", "is_deleted": 1}]
            }),
        )
        .unwrap();
        let stored_content: String = db
            .query_row(
                "SELECT content FROM server_notes WHERE user_id='owner' AND note_id='n1'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(stored_content, "");
        assert_eq!(
            db::user_storage_bytes(&db, "owner").unwrap(),
            db::MAX_ACCOUNT_STORAGE - 100
        );

        // Reclaimed space can now be used by a new note
        push(
            &db,
            "owner",
            &json!({
                "device_id": "dev1",
                "notes": [{"note_id": "n2", "file_path": "reclaimed.md", "content": "d".repeat(100)}]
            }),
        )
        .unwrap();
    }

    #[test]
    fn push_prunes_changelog_rows_above_cap() {
        let pool = db::Pool::open(":memory:").unwrap();
        let db = pool.get();
        setup_user(&db, "owner");

        // Seed MAX_USER_CHANGELOG + 5 rows
        {
            let tx = db::transaction(&db).unwrap();
            let mut stmt = tx
                .prepare("INSERT INTO server_changelog(user_id,note_id,file_path,content_hash,device_id,device_name,is_deleted,updated_at) VALUES('owner','n','a.md','h','d','dev',0,1)")
                .unwrap();
            for _ in 0..(MAX_USER_CHANGELOG + 5) {
                stmt.execute([]).unwrap();
            }
            drop(stmt);
            tx.commit().unwrap();
        }

        push(
            &db,
            "owner",
            &json!({
                "device_id": "d",
                "notes": [{"note_id": "latest", "file_path": "latest.md", "content": "hi"}]
            }),
        )
        .unwrap();

        let count: i64 = db
            .query_row(
                "SELECT count(*) FROM server_changelog WHERE user_id='owner'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(count, MAX_USER_CHANGELOG);
    }
}
