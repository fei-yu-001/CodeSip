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
    let tx = db::transaction(db)?;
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
    let (lib, expected, previous) = if q("libraryId").is_empty() {
        (
            db::create_library(&tx, uid, &json!({"name":name,"kind":kind}))?,
            0,
            Vec::<String>::new(),
        )
    } else {
        let lib = db::library(&tx, uid, q("libraryId"))?;
        if lib["kind"].as_str() != Some(kind) {
            return Err(ApiError::new(400, "更新目标的项目类型不匹配"));
        }
        let expected = q("baseRevision")
            .parse::<i64>()
            .ok()
            .filter(|n| *n >= 0)
            .ok_or_else(|| ApiError::new(400, "更新项目需要有效的版本号"))?;
        if lib["revision"].as_i64() != Some(expected) {
            return Err(ApiError::new(409, "项目已更新，请重新检查导入内容"));
        }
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
        // A file cannot also be a directory. Check every ancestor, including
        // paths inside the incoming ZIP, so no imported file vanishes in the UI.
        let paths: HashSet<&str> = incoming.union(&existing).copied().collect();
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
    }
    if preview {
        // Validate quotas using the same transaction as a real import. Dropping
        // the transaction rolls back all writes, including a provisional library.
        let result = json!({"revision":expected,"paths":files.iter().map(|f| &f.path).collect::<Vec<_>>(),"conflicts":conflicts});
        db::put_inner(&tx, id, &files, &deleted, expected)?;
        return Ok(result);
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
