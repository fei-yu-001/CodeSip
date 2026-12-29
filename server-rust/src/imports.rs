//! File-tree imports are explicit merges. Keep the legacy ZIP replacement
//! contract only for clients that do not opt in to mode=merge.
use crate::{
    db,
    error::{ApiError, Result},
    files,
};
use rusqlite::Connection;
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};

pub fn import(
    db: &Connection,
    uid: &str,
    query: &HashMap<String, String>,
    filename: &str,
    bytes: &[u8],
) -> Result<Value> {
    let q = |key: &str| query.get(key).map(String::as_str).unwrap_or("");
    let merge = match q("mode") {
        "" => false,
        "merge" => true,
        _ => return Err(ApiError::new(400, "导入方式无效")),
    };
    let preview = match q("preview") {
        "" => false,
        "1" if merge => true,
        _ => return Err(ApiError::new(400, "导入预览参数无效")),
    };
    let policy = q("conflicts");
    if !matches!(policy, "" | "ask" | "skip" | "overwrite")
        || (!merge && (!policy.is_empty() || !q("directory").is_empty()))
    {
        return Err(ApiError::new(400, "导入参数无效"));
    }
    let imported = files::read_import(filename, bytes, merge)?;
    let directory = if q("directory").is_empty() {
        String::new()
    } else {
        let path = files::clean_path(q("directory"))?;
        if files::excluded(&path) {
            return Err(ApiError::new(400, "此目录不参与导入"));
        }
        path
    };
    let mut files = imported.files;
    if !directory.is_empty() {
        for file in &mut files {
            file.path = files::clean_path(&format!("{}/{}", directory, file.path))?;
        }
    }
    let kind = if q("kind").is_empty() {
        "code"
    } else {
        q("kind")
    };
    let name = if q("name").is_empty() {
        &imported.name
    } else {
        q("name")
    };
    if preview {
        let tx = db.unchecked_transaction()?;
        let (expected, previous) = if q("libraryId").is_empty() {
            db::validate_new_library(&tx, uid, name, kind)?;
            (0, Vec::<(String, i64)>::new())
        } else {
            let lib = db::library(&tx, uid, q("libraryId"))?;
            let expected = validate_existing_target(&lib, kind, q("baseRevision"))?;
            let previous = db::library_file_sizes(&tx, q("libraryId"))?;
            (expected, previous)
        };
        let existing: HashSet<&str> = previous.iter().map(|(path, _)| path.as_str()).collect();
        let incoming: HashSet<&str> = files.iter().map(|f| f.path.as_str()).collect();
        let conflicts: Vec<&str> = files
            .iter()
            .filter(|f| existing.contains(f.path.as_str()))
            .map(|f| f.path.as_str())
            .collect();
        check_path_collisions(&existing, &incoming)?;
        validate_preview_quotas(&tx, uid, &previous, &files)?;
        let result = json!({"revision":expected,"paths":files.iter().map(|f| &f.path).collect::<Vec<_>>(),"conflicts":conflicts});
        tx.commit()?;
        return Ok(result);
    }
    let tx = db::transaction(db)?;
    let (lib, expected, previous) = if q("libraryId").is_empty() {
        (
            db::create_library(&tx, uid, &json!({"name":name,"kind":kind}))?,
            0,
            Vec::<String>::new(),
        )
    } else {
        let lib = db::library(&tx, uid, q("libraryId"))?;
        let expected = validate_existing_target(&lib, kind, q("baseRevision"))?;
        let paths = tx
            .prepare("SELECT path FROM files WHERE library_id=? ORDER BY path")?
            .query_map([q("libraryId")], |row| row.get(0))?
            .collect::<rusqlite::Result<Vec<String>>>()?;
        (lib, expected, paths)
    };
    let id = lib["id"].as_str().unwrap();
    let existing: HashSet<&str> = previous.iter().map(String::as_str).collect();
    let incoming: HashSet<&str> = files.iter().map(|f| f.path.as_str()).collect();
    let conflicts: Vec<&str> = files
        .iter()
        .filter(|f| existing.contains(f.path.as_str()))
        .map(|f| f.path.as_str())
        .collect();
    let deleted: Vec<String> = previous
        .iter()
        .filter(|path| !merge && imported.replace && !incoming.contains(path.as_str()))
        .cloned()
        .collect();
    if merge {
        check_path_collisions(&existing, &incoming)?;
    }
    if merge && !conflicts.is_empty() && matches!(policy, "" | "ask") {
        return Err(ApiError::new(409, "存在同名文件，请先选择跳过或确认覆盖"));
    }
    let skipped = if merge && policy == "skip" {
        conflicts.len()
    } else {
        0
    };
    if skipped > 0 {
        files.retain(|f| !existing.contains(f.path.as_str()));
    }
    let imported_count = files.len();
    let first_path = files
        .iter()
        .find(|f| {
            f.path
                .rsplit('/')
                .next()
                .is_some_and(|name| name.eq_ignore_ascii_case("readme.md"))
        })
        .or(files.first())
        .map(|f| f.path.clone());
    if !files.is_empty() || !deleted.is_empty() {
        db::put_inner(&tx, id, &files, &deleted, expected)?;
    }
    let lib = db::library(&tx, uid, id)?;
    tx.commit()?;
    Ok(json!({"library":lib,"imported":imported_count,"skipped":skipped,"firstPath":first_path}))
}

fn validate_existing_target(lib: &Value, kind: &str, base_revision: &str) -> Result<i64> {
    if lib["kind"].as_str() != Some(kind) {
        return Err(ApiError::new(400, "更新目标的项目类型不匹配"));
    }
    let expected = base_revision
        .parse::<i64>()
        .ok()
        .filter(|n| *n >= 0)
        .ok_or_else(|| ApiError::new(400, "更新项目需要有效的版本号"))?;
    if lib["revision"].as_i64() != Some(expected) {
        return Err(ApiError::new(409, "项目已更新，请重新检查导入内容"));
    }
    Ok(expected)
}

fn check_path_collisions(existing: &HashSet<&str>, incoming: &HashSet<&str>) -> Result<()> {
    // A file cannot also be a directory. Check every ancestor, including
    // paths inside the incoming ZIP, so no imported file vanishes in the UI.
    let paths: HashSet<&str> = incoming.union(existing).copied().collect();
    for path in &paths {
        for (index, _) in path.match_indices('/') {
            if paths.contains(&path[..index]) {
                return Err(ApiError::new(
                    400,
                    "目标路径中存在同名文件和文件夹，请更换导入目录",
                ));
            }
        }
    }
    Ok(())
}

fn validate_preview_quotas(
    db: &Connection,
    uid: &str,
    previous: &[(String, i64)],
    files: &[files::ImportedFile],
) -> Result<()> {
    let mut previous_bytes = 0i64;
    let mut sizes: HashMap<&str, i64> = HashMap::with_capacity(previous.len() + files.len());
    for (path, size) in previous {
        previous_bytes = previous_bytes
            .checked_add(*size)
            .ok_or_else(|| ApiError::new(413, "项目最多 4000 个文件，合计 256 MB"))?;
        sizes.insert(path.as_str(), *size);
    }
    let mut seen = HashSet::with_capacity(files.len());
    for f in files {
        let path = files::clean_path(&f.path)?;
        if files::excluded(&path) {
            return Err(ApiError::new(400, "此路径不参与同步"));
        }
        if !seen.insert(path) {
            return Err(ApiError::new(400, "存在重复文件"));
        }
        if f.bytes.len() > files::MAX_FILE {
            return Err(ApiError::new(413, "单个文件不得超过 8 MB"));
        }
        let size = i64::try_from(f.bytes.len())
            .map_err(|_| ApiError::new(413, "单个文件不得超过 8 MB"))?;
        sizes.insert(f.path.as_str(), size);
    }
    let merged_bytes = sizes
        .values()
        .try_fold(0i64, |acc, &size| acc.checked_add(size));
    if sizes.len() > files::MAX_FILES
        || merged_bytes.is_none_or(|total| total > files::MAX_LIBRARY as i64)
    {
        return Err(ApiError::new(413, "项目最多 4000 个文件，合计 256 MB"));
    }
    let merged_bytes = merged_bytes.unwrap();
    let account_bytes = db::account_bytes(db, uid)?;
    let projected_account = account_bytes
        .checked_sub(previous_bytes)
        .and_then(|base| base.checked_add(merged_bytes));
    if projected_account.is_none_or(|total| total > db::MAX_ACCOUNT) {
        return Err(ApiError::new(
            413,
            "账号存储已达 512 MB，请删除不再需要的副本",
        ));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::params;
    use std::io::Write;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn setup_db() -> Connection {
        let db = Connection::open_in_memory().unwrap();
        db::initialize(&db).unwrap();
        db.execute(
            "INSERT INTO users VALUES('owner','owner@example.test','unused')",
            [],
        )
        .unwrap();
        db
    }

    fn insert_library(db: &Connection, id: &str, uid: &str, name: &str, kind: &str, rev: i64) {
        db.execute(
            "INSERT INTO libraries VALUES(?,?,?,?,?,?)",
            params![id, uid, name, kind, rev, "2026-01-01T00:00:00.000Z"],
        )
        .unwrap();
    }

    fn insert_file_meta(db: &Connection, lib_id: &str, path: &str, size: i64) {
        db.execute(
            "INSERT INTO files VALUES(?,?,?, ?,1,'text/plain',x'00')",
            params![lib_id, path, "synthetic-hash", size],
        )
        .unwrap();
    }

    fn query(pairs: &[(&str, &str)]) -> HashMap<String, String> {
        pairs
            .iter()
            .map(|(k, v)| ((*k).to_string(), (*v).to_string()))
            .collect()
    }

    fn make_zip(entries: &[(&str, &[u8])]) -> Vec<u8> {
        let mut cursor = std::io::Cursor::new(Vec::new());
        {
            let mut writer = zip::ZipWriter::new(&mut cursor);
            let options = zip::write::SimpleFileOptions::default()
                .compression_method(zip::CompressionMethod::Stored);
            for (path, bytes) in entries {
                writer.start_file(*path, options).unwrap();
                writer.write_all(bytes).unwrap();
            }
            writer.finish().unwrap();
        }
        cursor.into_inner()
    }

    #[test]
    fn preview_validates_without_write_lock_or_mutations() {
        let unique = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let db_path = std::env::temp_dir().join(format!(
            "codesip-preview-readonly-{}-{unique}.sqlite",
            std::process::id()
        ));
        let reader = Connection::open(&db_path).unwrap();
        db::initialize(&reader).unwrap();
        reader
            .execute(
                "INSERT INTO users VALUES('owner','owner@example.test','unused')",
                [],
            )
            .unwrap();
        insert_library(&reader, "lib-1", "owner", "Existing", "notes", 2);
        insert_file_meta(&reader, "lib-1", "keep.md", 10);
        // Set busy_timeout=0 so any attempt to acquire a write lock fails immediately.
        reader.execute_batch("PRAGMA busy_timeout=0;").unwrap();

        let writer = Connection::open(&db_path).unwrap();
        writer.execute_batch("BEGIN IMMEDIATE;").unwrap();

        let changes_before = reader.total_changes();
        let new_preview = import(
            &reader,
            "owner",
            &query(&[("mode", "merge"), ("preview", "1"), ("kind", "notes")]),
            "fresh.md",
            b"# Fresh",
        )
        .unwrap();
        assert_eq!(new_preview["revision"], 0);
        assert_eq!(new_preview["paths"], json!(["fresh.md"]));
        assert_eq!(new_preview["conflicts"], json!([]));

        let existing_preview = import(
            &reader,
            "owner",
            &query(&[
                ("mode", "merge"),
                ("preview", "1"),
                ("kind", "notes"),
                ("libraryId", "lib-1"),
                ("baseRevision", "2"),
            ]),
            "keep.md",
            b"# Updated",
        )
        .unwrap();
        assert_eq!(existing_preview["revision"], 2);
        assert_eq!(existing_preview["paths"], json!(["keep.md"]));
        assert_eq!(existing_preview["conflicts"], json!(["keep.md"]));
        assert_eq!(reader.total_changes(), changes_before);

        writer.execute_batch("ROLLBACK;").unwrap();
        drop(writer);
        drop(reader);
        for suffix in ["", "-wal", "-shm"] {
            let _ = std::fs::remove_file(format!("{}{}", db_path.display(), suffix));
        }
    }

    #[test]
    fn preview_enforces_file_count_library_bytes_account_bytes_and_overwrite_delta() {
        let db = setup_db();
        insert_library(&db, "lib-count", "owner", "Count", "notes", 1);
        for i in 0..files::MAX_FILES {
            insert_file_meta(&db, "lib-count", &format!("f/{i}.md"), 1);
        }
        let changes_before = db.total_changes();
        // Adding a 4001st file fails with 413.
        let err = import(
            &db,
            "owner",
            &query(&[
                ("mode", "merge"),
                ("preview", "1"),
                ("kind", "notes"),
                ("libraryId", "lib-count"),
                ("baseRevision", "1"),
            ]),
            "extra.md",
            b"x",
        )
        .unwrap_err();
        assert_eq!(err.0, 413);
        assert_eq!(err.1, "项目最多 4000 个文件，合计 256 MB");

        // Overwriting an existing file stays at 4000 files and succeeds.
        let ok = import(
            &db,
            "owner",
            &query(&[
                ("mode", "merge"),
                ("preview", "1"),
                ("kind", "notes"),
                ("libraryId", "lib-count"),
                ("baseRevision", "1"),
                ("directory", "f"),
            ]),
            "0.md",
            b"updated",
        )
        .unwrap();
        assert_eq!(ok["conflicts"], json!(["f/0.md"]));
        assert_eq!(db.total_changes(), changes_before);

        // Library byte limit (256 MB) and overwrite delta:
        insert_library(&db, "lib-bytes", "owner", "Bytes", "notes", 0);
        let almost_full = files::MAX_LIBRARY as i64 - 10;
        insert_file_meta(&db, "lib-bytes", "big.md", almost_full);

        let changes_before = db.total_changes();
        // New file of 11 bytes exceeds 256 MB.
        let err = import(
            &db,
            "owner",
            &query(&[
                ("mode", "merge"),
                ("preview", "1"),
                ("kind", "notes"),
                ("libraryId", "lib-bytes"),
                ("baseRevision", "0"),
            ]),
            "small.md",
            b"0123456789a",
        )
        .unwrap_err();
        assert_eq!(err.0, 413);
        assert_eq!(err.1, "项目最多 4000 个文件，合计 256 MB");

        // Overwriting big.md with a smaller file replaces its previous size rather than double-counting.
        let ok = import(
            &db,
            "owner",
            &query(&[
                ("mode", "merge"),
                ("preview", "1"),
                ("kind", "notes"),
                ("libraryId", "lib-bytes"),
                ("baseRevision", "0"),
            ]),
            "big.md",
            b"tiny replacement",
        )
        .unwrap();
        assert_eq!(ok["conflicts"], json!(["big.md"]));
        assert_eq!(db.total_changes(), changes_before);

        // Account byte limit (512 MB) across libraries:
        insert_library(&db, "lib-other", "owner", "Other", "notes", 0);
        // Existing account usage: 4000 + (256MB - 10) = 256MB + 3990.
        // Add another 256MB - 4000 so remaining account headroom is 10 bytes.
        insert_file_meta(
            &db,
            "lib-other",
            "fill.md",
            files::MAX_LIBRARY as i64 - 4000,
        );

        let changes_before = db.total_changes();
        // Importing 11 bytes into a new library exceeds 512 MB account quota.
        let err = import(
            &db,
            "owner",
            &query(&[("mode", "merge"), ("preview", "1"), ("kind", "notes")]),
            "over.md",
            b"0123456789a",
        )
        .unwrap_err();
        assert_eq!(err.0, 413);
        assert_eq!(err.1, "账号存储已达 512 MB，请删除不再需要的副本");

        // Importing 10 bytes fits exactly within 512 MB.
        let ok = import(
            &db,
            "owner",
            &query(&[("mode", "merge"), ("preview", "1"), ("kind", "notes")]),
            "exact.md",
            b"0123456789",
        )
        .unwrap();
        assert_eq!(ok["revision"], 0);

        // Overwriting an existing file in lib-bytes with a smaller file frees account space
        // even when account is near 512 MB.
        let ok = import(
            &db,
            "owner",
            &query(&[
                ("mode", "merge"),
                ("preview", "1"),
                ("kind", "notes"),
                ("libraryId", "lib-bytes"),
                ("baseRevision", "0"),
            ]),
            "big.md",
            b"shrunk",
        )
        .unwrap();
        assert_eq!(ok["conflicts"], json!(["big.md"]));
        assert_eq!(db.total_changes(), changes_before);
    }

    #[test]
    fn preview_enforces_60_library_limit_and_invalid_metadata_without_inserting() {
        let db = setup_db();
        for i in 0..60 {
            insert_library(
                &db,
                &format!("lib-{i}"),
                "owner",
                &format!("Lib {i}"),
                "code",
                0,
            );
        }
        let changes_before = db.total_changes();
        let err = import(
            &db,
            "owner",
            &query(&[("mode", "merge"), ("preview", "1"), ("kind", "notes")]),
            "note.md",
            b"# hi",
        )
        .unwrap_err();
        assert_eq!(err.0, 413);
        assert_eq!(err.1, "最多保存 60 个项目或笔记库");

        let err = import(
            &db,
            "owner",
            &query(&[
                ("mode", "merge"),
                ("preview", "1"),
                ("kind", "invalid"),
                ("name", "Valid"),
            ]),
            "note.md",
            b"# hi",
        )
        .unwrap_err();
        assert_eq!(err.0, 400);
        assert_eq!(err.1, "请填写项目名称并选择类型");

        let count: i64 = db
            .query_row(
                "SELECT count(*) FROM libraries WHERE user_id='owner'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(count, 60);
        assert_eq!(db.total_changes(), changes_before);
    }

    #[test]
    fn real_import_and_merge_continue_to_commit_normally() {
        let db = setup_db();
        let archive = make_zip(&[("README.md", b"# Hello"), ("src/main.rs", b"fn main() {}")]);
        let created = import(
            &db,
            "owner",
            &query(&[("mode", "merge"), ("kind", "code"), ("name", "Demo")]),
            "demo.zip",
            &archive,
        )
        .unwrap();
        let lib_id = created["library"]["id"].as_str().unwrap().to_string();
        assert_eq!(created["imported"], 2);
        assert_eq!(created["skipped"], 0);
        assert_eq!(created["firstPath"], "README.md");
        assert_eq!(created["library"]["revision"], 1);
        assert_eq!(created["library"]["fileCount"], 2);

        let merged = import(
            &db,
            "owner",
            &query(&[
                ("mode", "merge"),
                ("kind", "code"),
                ("libraryId", &lib_id),
                ("baseRevision", "1"),
                ("conflicts", "overwrite"),
            ]),
            "README.md",
            b"# Updated",
        )
        .unwrap();
        assert_eq!(merged["imported"], 1);
        assert_eq!(merged["library"]["revision"], 2);
        assert_eq!(merged["library"]["fileCount"], 2);
        assert_eq!(
            db::file(&db, "owner", &lib_id, "README.md").unwrap().bytes,
            b"# Updated"
        );
    }
}
