use crate::{
    db,
    error::{ApiError, Result},
    files, reader, sync,
};
use axum::{
    body::{Body, to_bytes},
    extract::{ConnectInfo, Request, State as AxumState},
    http::{HeaderMap, HeaderValue, StatusCode},
    response::{IntoResponse, Response},
};
use rusqlite::Connection;
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    io::Write,
    net::{IpAddr, SocketAddr},
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use subtle::ConstantTimeEq;
use tower::ServiceExt;

pub struct State {
    pub pool: db::Pool,
    pub setup: String,
    pub cross_site_cookies: bool,
    pub origins: Vec<String>,
    pub static_dir: String,
    pub deploy_mode: String,
    pub jobs: Arc<tokio::sync::Semaphore>,
    pub uploads: Arc<tokio::sync::Semaphore>,
    pub rates: Mutex<HashMap<(IpAddr, bool), (Instant, u32)>>,
    pub rate_limit: bool,
}
fn header<'a>(headers: &'a HeaderMap, key: &str) -> &'a str {
    headers.get(key).and_then(|s| s.to_str().ok()).unwrap_or("")
}
fn session_cookie(headers: &HeaderMap) -> Option<&str> {
    header(headers, "cookie")
        .split(';')
        .find_map(|part| part.trim().strip_prefix("codesip_session="))
}
fn auth_route(path: &str) -> bool {
    matches!(
        path,
        "/api/auth/setup" | "/api/auth/login" | "/api/v1/auth/login"
    )
}
fn is_control_plane_route(path: &str) -> bool {
    matches!(
        path,
        "/api/health"
            | "/api/v1/system/capabilities"
            | "/api/auth/wechat/status"
            | "/api/status"
            | "/api/auth/setup"
            | "/api/auth/login"
            | "/api/v1/auth/login"
            | "/api/session"
            | "/api/auth/logout"
    )
}
fn check_deploy_mode(state: &State, path: &str) -> Result<()> {
    if state.deploy_mode == "cloud_control_only"
        && path.starts_with("/api/")
        && !is_control_plane_route(path)
    {
        return Err(ApiError::new(403, "当前部署模式未启用数据面接口"));
    }
    Ok(())
}
fn is_write(method: &str) -> bool {
    matches!(method, "POST" | "PUT" | "PATCH" | "DELETE")
}
fn page_csp(static_dir: &str) -> &'static str {
    let is_workbench = std::path::Path::new(static_dir)
        .file_name()
        .and_then(|name| name.to_str())
        == Some("workbench");
    if is_workbench {
        "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; font-src 'self' data:; media-src blob:; connect-src 'self' https: http://localhost:* http://127.0.0.1:*; worker-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'"
    } else {
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; font-src 'self' data:; media-src blob:; connect-src 'self' https: http://localhost:* http://127.0.0.1:*; worker-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'"
    }
}
fn capabilities(state: &State) -> Value {
    let data_plane = state.deploy_mode == "self_hosted";
    json!({
        "deploy_mode": state.deploy_mode,
        "modules": {
            "devices": true,
            "ai_hub": true,
            "theme": true,
            "reader": data_plane,
            "conflicts": data_plane,
            "share": data_plane,
        },
        "storage": if data_plane { "sqlite + cas" } else { "control-plane only" },
        "version": env!("CARGO_PKG_VERSION"),
    })
}
fn approved_origin(state: &State, headers: &HeaderMap) -> Option<String> {
    let origin = header(headers, "origin");
    (!origin.is_empty() && state.origins.iter().any(|value| value == origin))
        .then(|| origin.to_owned())
}
fn add_cors(state: &State, request: &HeaderMap, response: &mut HeaderMap) {
    let Some(origin) = approved_origin(state, request) else {
        return;
    };
    if let Ok(value) = HeaderValue::from_str(&origin) {
        response.insert("access-control-allow-origin", value);
        response.insert("access-control-allow-credentials", HeaderValue::from_static("true"));
        response.append("vary", HeaderValue::from_static("Origin"));
    }
}
fn preflight(state: &State, request: &HeaderMap) -> bool {
    let method = header(request, "access-control-request-method");
    let headers = header(request, "access-control-request-headers");
    approved_origin(state, request).is_some()
        && matches!(method, "GET" | "HEAD" | "POST" | "PUT" | "PATCH" | "DELETE")
        && headers.split(',').all(|value| {
            matches!(value.trim().to_ascii_lowercase().as_str(), "" | "content-type" | "authorization")
        })
}
fn check_origin(state: &State, method: &str, headers: &HeaderMap) -> Result<()> {
    if is_write(method)
        && !header(headers, "authorization").starts_with("Bearer ")
        && !state.origins.iter().any(|s| s == header(headers, "origin"))
    {
        return Err(ApiError::new(403, "请求来源无效，请从 CodeSip 页面操作"));
    }
    Ok(())
}
fn rate(state: &State, path: &str, headers: &HeaderMap, peer: SocketAddr) -> Result<()> {
    if !state.rate_limit {
        return Ok(());
    }
    let ip = if peer.ip() == IpAddr::from([127, 0, 0, 1]) {
        header(headers, "x-forwarded-for")
            .rsplit(',')
            .next()
            .and_then(|s| s.trim().parse().ok())
            .unwrap_or(peer.ip())
    } else {
        peer.ip()
    };
    let mut rates = state.rates.lock().map_err(ApiError::internal)?;
    if rates.len() > 10000 {
        rates.retain(|_, v| v.0.elapsed() < Duration::from_secs(60));
        if rates.len() > 10000 {
            return Err(ApiError::new(429, "操作太频繁，请稍后再试"));
        }
    }
    let auth = auth_route(path);
    let count = rates.entry((ip, auth)).or_insert((Instant::now(), 0));
    if count.0.elapsed() >= Duration::from_secs(60) {
        *count = (Instant::now(), 0);
    }
    count.1 = count.1.saturating_add(1);
    if count.1 > if auth { 8 } else { 400 } {
        return Err(ApiError::new(429, "操作太频繁，请稍后再试"));
    }
    Ok(())
}
pub async fn handler(
    AxumState(state): AxumState<Arc<State>>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    req: Request,
) -> Response {
    let req_path = req.uri().path().to_owned();
    let api = req_path.starts_with("/api/");
    let widget_sandbox = req_path == "/widget-sandbox.html";
    let request_headers = req.headers().clone();
    let is_preflight = req.method() == "OPTIONS";
    let mut response = if is_preflight {
        if api && preflight(&state, &request_headers) {
            let mut response = Response::new(Body::empty());
            *response.status_mut() = StatusCode::NO_CONTENT;
            let headers = response.headers_mut();
            add_cors(&state, &request_headers, headers);
            headers.insert("access-control-allow-methods", HeaderValue::from_static("GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS"));
            headers.insert("access-control-allow-headers", HeaderValue::from_static("Content-Type, Authorization"));
            headers.insert("access-control-max-age", HeaderValue::from_static("600"));
            response
        } else {
            ApiError::new(403, "请求来源无效").into_response()
        }
    } else {
        match handle(state.clone(), peer, req).await {
            Ok(r) => r,
            Err(e) => e.into_response(),
        }
    };
    let h = response.headers_mut();
    add_cors(&state, &request_headers, h);
    h.insert(
        "x-content-type-options",
        HeaderValue::from_static("nosniff"),
    );
    h.insert("referrer-policy", HeaderValue::from_static("same-origin"));
    h.insert(
        "x-frame-options",
        HeaderValue::from_static(if widget_sandbox { "SAMEORIGIN" } else { "DENY" }),
    );
    if api {
        h.insert("cache-control", HeaderValue::from_static("no-store"));
    } else if widget_sandbox {
        h.insert(
            "content-security-policy",
            HeaderValue::from_static("default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'self'"),
        );
    } else {
        // User-configured model APIs are called by the client. This policy must
        // allow HTTPS gateways while imported files retain their sandbox policy.
        h.insert(
            "content-security-policy",
            HeaderValue::from_static(page_csp(&state.static_dir)),
        );
    }
    if response.status() == StatusCode::TOO_MANY_REQUESTS {
        response
            .headers_mut()
            .insert("retry-after", HeaderValue::from_static("60"));
    }
    response
}
async fn handle(state: Arc<State>, peer: SocketAddr, req: Request) -> Result<Response> {
    let path = req.uri().path().to_owned();
    let method = req.method().as_str().to_owned();
    check_origin(&state, &method, req.headers())?;
    if !path.starts_with("/api/") {
        let serve = tower_http::services::ServeDir::new(&state.static_dir)
            .append_index_html_on_directories(true)
            .fallback(tower_http::services::ServeFile::new(
                std::path::Path::new(&state.static_dir).join("index.html"),
            ));
        let response = serve.oneshot(req).await.map_err(ApiError::internal)?;
        let (mut parts, body) = response.into_parts();
        parts.headers.insert(
            "cache-control",
            HeaderValue::from_static(if path.starts_with("/assets/") {
                "public, max-age=31536000, immutable"
            } else {
                "no-cache"
            }),
        );
        return Ok(Response::from_parts(parts, Body::new(body)));
    }
    rate(&state, &path, req.headers(), peer)?;
    check_deploy_mode(&state, &path)?;
    if path == "/api/health" && (method == "GET" || method == "HEAD") {
        let mut output = Output::json(
            json!({"status":"ok","app":"codesip","version":"0.1.0","runtime":"rust"}),
        )?;
        if method == "HEAD" {
            output.body.clear();
        }
        return Ok(output.response());
    }
    // Runtime deployment probe: the same static workbench bundle hides or
    // unlocks data-plane modules from this public capability document.
    if path == "/api/v1/system/capabilities" && (method == "GET" || method == "HEAD") {
        let mut output = Output::json(capabilities(&state))?;
        if method == "HEAD" {
            output.body.clear();
        }
        return Ok(output.response());
    }
    // Older installed shells can still ask for the retired capability. Keep a
    // disabled response, but never initialize OAuth state or read request bodies.
    if path.starts_with("/api/auth/wechat/") {
        if path == "/api/auth/wechat/status" && (method == "GET" || method == "HEAD") {
            let mut output = Output::json(json!({"enabled":false}))?;
            if method == "HEAD" {
                output.body.clear();
            }
            return Ok(output.response());
        }
        return Err(ApiError::new(404, "请使用账号密码登录"));
    }
    let upload = method == "POST"
        && (path == "/api/import" || path == "/api/import/tree" || path == "/api/v1/assets/upload");
    let upload_permit = if upload {
        Some(
            tokio::time::timeout(
                Duration::from_secs(10),
                state.uploads.clone().acquire_owned(),
            )
            .await
            .map_err(|_| ApiError::new(503, "服务繁忙，请稍后重试"))?
            .map_err(ApiError::internal)?,
        )
    } else {
        None
    };
    // Admission before reading bodies bounds request buffers and CPU work. Waiting
    // happens asynchronously; health and static files don't share these permits.
    let permit = tokio::time::timeout(Duration::from_secs(10), state.jobs.clone().acquire_owned())
        .await
        .map_err(|_| ApiError::new(503, "服务繁忙，请稍后重试"))?
        .map_err(ApiError::internal)?;
    let uri = req.uri().to_string();
    let headers = req.headers().clone();
    let max = if upload {
        files::MAX_ARCHIVE + 65536
    } else if method == "PUT" && path.ends_with("/document-copy") {
        3 * 1024 * 1024
    } else if path.contains("/annotations/") && method == "PUT" {
        64 * 1024
    } else if path.contains("/annotations/") && method == "DELETE" {
        1024
    } else {
        12 * 1024 * 1024
    };
    let bytes = tokio::time::timeout(Duration::from_secs(30), to_bytes(req.into_body(), max))
        .await
        .map_err(|_| ApiError::new(408, "请求超时，请重试"))?
        .map_err(|_| ApiError::new(413, "请求内容过大"))?;
    let mut attachment = None;
    if upload {
        let boundary = multer::parse_boundary(header(&headers, "content-type"))
            .map_err(|_| ApiError::new(400, "请选择上传文件"))?;
        let mut form =
            multer::Multipart::new(Body::from(bytes.clone()).into_data_stream(), boundary);
        let field = form
            .next_field()
            .await
            .map_err(|_| ApiError::new(400, "上传文件无效"))?
            .ok_or_else(|| ApiError::new(400, "请选择上传文件"))?;
        let name = field
            .file_name()
            .ok_or_else(|| ApiError::new(400, "请选择上传文件"))?
            .to_owned();
        let content = field
            .bytes()
            .await
            .map_err(|_| ApiError::new(400, "上传文件无效"))?;
        if content.len() > files::MAX_ARCHIVE {
            return Err(ApiError::new(413, "ZIP 不得超过 24 MB"));
        }
        if form
            .next_field()
            .await
            .map_err(|_| ApiError::new(400, "上传文件无效"))?
            .is_some()
        {
            return Err(ApiError::new(413, "每次只能上传一个文件"));
        }
        attachment = Some((name, content));
    }
    tokio::task::spawn_blocking(move || {
        let _permit = permit;
        let _upload_permit = upload_permit;
        let mut output = {
            let connection = state.pool.get();
            dispatch(
                &connection,
                &state,
                &method,
                &uri,
                &headers,
                &bytes,
                attachment,
            )?
        };
        if method == "GET" && output.reading {
            output.compress(header(&headers, "accept-encoding"))?;
        }
        if method == "HEAD" {
            output.body.clear();
        }
        Ok(output.response())
    })
    .await
    .map_err(ApiError::internal)?
}
struct Output {
    body: Vec<u8>,
    headers: Vec<(&'static str, String)>,
    reading: bool,
}
impl Output {
    fn json(value: Value) -> Result<Self> {
        Ok(Self {
            body: serde_json::to_vec(&value).map_err(ApiError::internal)?,
            headers: vec![("content-type", "application/json; charset=utf-8".into())],
            reading: false,
        })
    }
    fn binary(bytes: Vec<u8>, media: &str) -> Self {
        Self {
            body: bytes,
            headers: vec![("content-type", media.into())],
            reading: false,
        }
    }
    fn cookie(mut self, token: &str, cross_site: bool) -> Self {
        self.headers.push((
            "set-cookie",
            format!(
                "codesip_session={token}; Max-Age=2592000; Path=/; HttpOnly; SameSite={}{}",
                if cross_site { "None" } else { "Strict" },
                if cross_site { "; Secure" } else { "" }
            ),
        ));
        self
    }
    fn compress(&mut self, accept: &str) -> Result<()> {
        if self.body.len() < 1024
            || !self.headers.iter().any(|(k, v)| {
                *k == "content-type"
                    && (v.starts_with("text/") || v.starts_with("application/json"))
            })
        {
            return Ok(());
        }
        self.headers.push(("vary", "Accept-Encoding".into()));
        let mut weights = HashMap::new();
        let lower = accept.to_ascii_lowercase();
        for part in lower.split(',') {
            let mut tokens = part.trim().split(';');
            let name = tokens.next().unwrap_or("").trim();
            let q = tokens
                .find_map(|s| s.trim().strip_prefix("q="))
                .map(|q| q.parse::<f64>().unwrap_or(0.))
                .unwrap_or(1.);
            weights.insert(name, if (0.0..=1.0).contains(&q) { q } else { 0.0 });
        }
        if *weights
            .get("gzip")
            .or_else(|| weights.get("*"))
            .unwrap_or(&0.)
            <= 0.
        {
            return Ok(());
        }
        let mut encoder = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::new(2));
        encoder.write_all(&self.body)?;
        let encoded = encoder.finish()?;
        if encoded.len() < self.body.len() {
            self.body = encoded;
            self.headers.push(("content-encoding", "gzip".into()));
        }
        Ok(())
    }
    fn response(self) -> Response {
        let mut response = Response::new(Body::from(self.body));
        for (key, value) in self.headers {
            if let Ok(value) = HeaderValue::from_str(&value) {
                response.headers_mut().insert(key, value);
            }
        }
        response
    }
}
fn dispatch(
    db: &Connection,
    state: &State,
    method: &str,
    uri: &str,
    headers: &HeaderMap,
    bytes: &[u8],
    attachment: Option<(String, axum::body::Bytes)>,
) -> Result<Output> {
    let (path, query) = uri.split_once('?').unwrap_or((uri, ""));
    check_deploy_mode(state, path)?;
    let query: HashMap<String, String> = url::form_urlencoded::parse(query.as_bytes())
        .into_owned()
        .collect();
    let q = |name: &str| query.get(name).map(String::as_str).unwrap_or("");
    let bearer = header(headers, "authorization").strip_prefix("Bearer ");
    let identity = if [
        "/api/status",
        "/api/auth/setup",
        "/api/auth/login",
        "/api/v1/auth/login",
    ]
    .contains(&path)
    {
        None
    } else {
        let identity =
            db::authenticate(db, bearer.or_else(|| session_cookie(headers)).unwrap_or(""))?;
        if let Some(id) = &identity.library_id
            && !(method == "GET" && path == format!("/api/libraries/{id}/manifest")
                || method == "POST" && uri == format!("/api/libraries/{id}/sync"))
        {
            return Err(ApiError::new(403, "此令牌仅能同步绑定的笔记库"));
        }
        Some(identity)
    };
    let input: Value = if attachment.is_some() || bytes.is_empty() {
        Value::Null
    } else {
        if !header(headers, "content-type")
            .split(';')
            .next()
            .unwrap_or("")
            .trim()
            .eq_ignore_ascii_case("application/json")
        {
            return Err(ApiError::new(415, "请求内容类型无效"));
        }
        serde_json::from_slice(bytes)?
    };
    let verb = if method == "HEAD" { "GET" } else { method };
    if verb == "GET" && path == "/api/status" {
        return Output::json(json!({"needsSetup":db::needs_setup(db)?}));
    }
    if method == "POST" && auth_route(path) {
        let user = if path == "/api/auth/setup" {
            if !db::needs_setup(db)? {
                return Err(ApiError::new(409, "账号已经建立，请登录"));
            }
            let token = input["setupToken"].as_str().unwrap_or("");
            if !bool::from(
                db::digest(token)
                    .as_bytes()
                    .ct_eq(db::digest(&state.setup).as_bytes()),
            ) {
                return Err(ApiError::new(403, "首次设置密钥不正确"));
            }
            db::create_user(db, &input)?
        } else {
            db::login(db, &input)?
        };
        let uid = user["id"].as_str().unwrap();
        let output = if path == "/api/v1/auth/login" {
            let secret = sync::register_device(db, uid, &input)?;
            let token = db::session(db, uid)?;
            Output::json(
                json!({"access_token":token,"refresh_token":token,"device_secret":secret,"user":user}),
            )?
        } else {
            Output::json(json!({"user":user}))?
        };
        return Ok(output.cookie(&db::session(db, uid)?, state.cross_site_cookies));
    }
    let identity = identity.ok_or_else(|| ApiError::new(404, "接口不存在"))?;
    let uid = identity.user["id"].as_str().unwrap();
    match (verb, path) {
        ("GET", "/api/session") => return Output::json(json!({"user":identity.user})),
        ("POST", "/api/auth/logout") => {
            if let Some(token) = session_cookie(headers) {
                db.execute("DELETE FROM sessions WHERE hash=?", [db::digest(token)])?;
            }
            let mut output = Output::json(json!({"ok":true}))?;
            output.headers.push((
                "set-cookie",
                format!(
                    "codesip_session=; Max-Age=0; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; SameSite={}{}",
                    if state.cross_site_cookies { "None" } else { "Strict" },
                    if state.cross_site_cookies { "; Secure" } else { "" },
                ),
            ));
            return Ok(output);
        }
        ("GET", "/api/libraries") => {
            return Output::json(json!({"libraries":db::libraries(db,uid)?}));
        }
        ("POST", "/api/libraries") => {
            let tx = db::transaction(db)?;
            let library = db::create_library(&tx, uid, &input)?;
            tx.commit()?;
            return Output::json(json!({"library":library}));
        }
        ("GET", "/api/v1/sync/changes") => {
            return Output::json(sync::changes(
                db,
                uid,
                q("since_seq").parse().unwrap_or(0),
                q("limit").parse().ok().filter(|n| *n != 0).unwrap_or(200),
            )?);
        }
        ("POST", "/api/v1/sync/push") => return Output::json(sync::push(db, uid, &input)?),
        ("POST", "/api/v1/assets/check") => {
            return Output::json(sync::check_assets(db, uid, &input)?);
        }
        ("POST", "/api/v1/assets/upload") => {
            let (_, bytes) = attachment.ok_or_else(|| ApiError::new(400, "缺少资产文件"))?;
            let hash = if q("hash").is_empty() {
                db::digest(&bytes)
            } else {
                q("hash").into()
            };
            return Output::json(sync::save_asset(db, uid, &hash, &bytes)?);
        }
        ("POST", "/api/import" | "/api/import/tree") => {
            let (filename, bytes) =
                attachment.ok_or_else(|| ApiError::new(400, "请选择 Markdown、文本或 ZIP 文件"))?;
            let mut options = query.clone();
            if path == "/api/import/tree" {
                if !q("mode").is_empty() && q("mode") != "merge" {
                    return Err(ApiError::new(400, "导入方式无效"));
                }
                options.insert("mode".into(), "merge".into());
            }
            return Output::json(crate::imports::import(
                db, uid, &options, &filename, &bytes,
            )?);
        }
        ("POST", "/api/demo") => {
            let examples: Vec<Value> = serde_json::from_str(include_str!("demo.json"))?;
            let tx = db::transaction(db)?;
            for (name, kind, range) in [
                ("一杯代码 · 示例项目", "code", 0..3),
                ("随手学 · 示例笔记", "notes", 3..5),
            ] {
                let lib = db::create_library(&tx, uid, &json!({"name":name,"kind":kind}))?;
                let files = examples[range]
                    .iter()
                    .map(|f| files::ImportedFile {
                        path: f["path"].as_str().unwrap().into(),
                        bytes: f["content"].as_str().unwrap().as_bytes().to_vec(),
                    })
                    .collect::<Vec<_>>();
                db::put_inner(&tx, lib["id"].as_str().unwrap(), &files, &[], 0)?;
            }
            tx.commit()?;
            return Output::json(json!({"libraries":db::libraries(db,uid)?}));
        }
        _ => {}
    }
    let segments = path
        .trim_start_matches('/')
        .split('/')
        .map(|s| {
            percent_encoding::percent_decode_str(s)
                .decode_utf8()
                .map(|s| s.into_owned())
                .map_err(|_| ApiError::new(400, "请求路径无效"))
        })
        .collect::<Result<Vec<_>>>()?;
    let segments = segments.iter().map(String::as_str).collect::<Vec<_>>();
    if let ["api", "v1", "assets", hash] = segments.as_slice()
        && verb == "GET"
    {
        return Ok(Output::binary(sync::asset(db, uid, hash)?, "image/png"));
    }
    if segments.len() >= 3 && segments[0] == "api" && segments[1] == "libraries" {
        let id = segments[2];
        if segments.get(3).is_some_and(|s| {
            *s == "annotations"
                || *s == "document-copy"
                || *s == "reader-state"
                || (*s == "file" && verb == "DELETE")
        }) && (session_cookie(headers).is_none()
            || headers.contains_key("authorization")
            || identity.library_id.is_some())
        {
            return Err(ApiError::new(403, "请通过网页登录后管理阅读内容"));
        }
        let action = segments.get(3).copied().unwrap_or("");
        if segments.len() == 5 && action == "annotations" {
            return Output::json(match verb {
                "PUT" => reader::put_annotation(db, uid, id, segments[4], &input)?,
                "DELETE" => reader::delete_annotation(db, uid, id, segments[4], &input)?,
                _ => return Err(ApiError::new(404, "接口不存在")),
            });
        }
        if segments.len() > 4 {
            return Err(ApiError::new(404, "接口不存在"));
        }
        let value = match (verb, action) {
            ("GET", "reader-state") => {
                let mut output = Output::json(reader::snapshot(db, uid, id)?)?;
                output.reading = true;
                return Ok(output);
            }
            ("GET", "manifest") => {
                let mut output = Output::json(db::manifest(db, uid, id)?)?;
                output.reading = true;
                return Ok(output);
            }
            ("GET", "file") => {
                let file = db::file(db, uid, id, q("path"))?;
                let media = if file.is_text && !q("path").to_lowercase().ends_with(".svg") {
                    "text/plain; charset=utf-8"
                } else {
                    &file.media
                };
                let mut output = Output::binary(file.bytes, media);
                output.headers.push((
                    "content-security-policy",
                    "default-src 'none'; sandbox".into(),
                ));
                output.reading = true;
                return Ok(output);
            }
            ("DELETE", "file") => db::remove_file(db, uid, id, &input)?,
            ("GET", "search") => db::search(db, uid, id, q("q"))?,
            ("GET", "annotations") => reader::annotations(db, uid, id, q("path"))?,
            ("GET", "document-copy") => json!({"copy":reader::get_copy(db,uid,id,q("path"))?}),
            ("PUT", "document-copy") => reader::put_copy(db, uid, id, &input)?,
            ("POST", "sync") => db::sync(db, uid, id, &input)?,
            ("POST", "token") => json!({"token":db::issue_token(db,uid,id)?}),
            ("DELETE", "token") => {
                db::library_kind(db, uid, id)?;
                db.execute("DELETE FROM tokens WHERE library_id=?", [id])?;
                json!({"ok":true})
            }
            ("DELETE", "") => {
                db::library_kind(db, uid, id)?;
                db.execute("DELETE FROM libraries WHERE id=?", [id])?;
                json!({"ok":true})
            }
            _ => return Err(ApiError::new(404, "接口不存在")),
        };
        return Output::json(value);
    }
    Err(ApiError::new(404, "接口不存在"))
}

#[cfg(test)]
mod cors_tests {
    use super::*;

    fn state() -> State {
        State {
            pool: db::Pool::open(":memory:").unwrap(),
            setup: "test-setup-token".into(),
            cross_site_cookies: true,
            origins: vec!["https://codesip-local.invalid".into()],
            static_dir: String::new(),
            deploy_mode: "self_hosted".into(),
            jobs: Arc::new(tokio::sync::Semaphore::new(1)),
            uploads: Arc::new(tokio::sync::Semaphore::new(1)),
            rates: Mutex::new(HashMap::new()),
            rate_limit: false,
        }
    }

    fn headers(entries: &[(&str, &str)]) -> HeaderMap {
        let mut result = HeaderMap::new();
        for (name, value) in entries {
            result.insert(name.parse::<axum::http::HeaderName>().unwrap(), value.parse().unwrap());
        }
        result
    }

    #[test]
    fn cors_reflects_only_an_explicit_origin_and_credentials() {
        let state = state();
        let request = headers(&[("origin", "https://codesip-local.invalid")]);
        let mut response = HeaderMap::new();
        add_cors(&state, &request, &mut response);
        assert_eq!(header(&response, "access-control-allow-origin"), "https://codesip-local.invalid");
        assert_eq!(header(&response, "access-control-allow-credentials"), "true");

        let hostile = headers(&[("origin", "https://evil.example")]);
        let mut response = HeaderMap::new();
        add_cors(&state, &hostile, &mut response);
        assert!(header(&response, "access-control-allow-origin").is_empty());
    }

    #[test]
    fn preflight_accepts_only_supported_methods_and_headers_from_allowlisted_apps() {
        let state = state();
        let request = headers(&[
            ("origin", "https://codesip-local.invalid"),
            ("access-control-request-method", "POST"),
            ("access-control-request-headers", "content-type,authorization"),
        ]);
        assert!(preflight(&state, &request));

        let mut hostile = request.clone();
        hostile.insert("origin", "https://evil.example".parse().unwrap());
        assert!(!preflight(&state, &hostile));
        let mut custom_header = request.clone();
        custom_header.insert("access-control-request-headers", "x-custom".parse().unwrap());
        assert!(!preflight(&state, &custom_header));
        let mut unsupported_method = request;
        unsupported_method.insert("access-control-request-method", "TRACE".parse().unwrap());
        assert!(!preflight(&state, &unsupported_method));
    }

    #[test]
    fn production_session_cookie_supports_the_packaged_cross_origin_client() {
        let cookie = Output::json(json!({"ok":true}))
            .unwrap()
            .cookie("session", true)
            .headers
            .into_iter()
            .find(|(name, _)| *name == "set-cookie")
            .unwrap()
            .1;
        assert!(cookie.contains("SameSite=None"));
        assert!(cookie.contains("Secure"));
        assert!(cookie.contains("HttpOnly"));
    }

    #[test]
    fn capabilities_hide_the_data_plane_only_in_cloud_control_mode() {
        let mut self_hosted = state();
        let document = capabilities(&self_hosted);
        assert_eq!(document["deploy_mode"], "self_hosted");
        assert_eq!(document["modules"]["reader"], true);
        assert_eq!(document["modules"]["conflicts"], true);
        assert_eq!(document["modules"]["share"], true);
        assert_eq!(document["storage"], "sqlite + cas");

        self_hosted.deploy_mode = "cloud_control_only".into();
        let document = capabilities(&self_hosted);
        assert_eq!(document["deploy_mode"], "cloud_control_only");
        assert_eq!(document["modules"]["devices"], true);
        assert_eq!(document["modules"]["ai_hub"], true);
        assert_eq!(document["modules"]["theme"], true);
        assert_eq!(document["modules"]["reader"], false);
        assert_eq!(document["modules"]["conflicts"], false);
        assert_eq!(document["modules"]["share"], false);
        assert_eq!(document["storage"], "control-plane only");
    }

    #[test]
    fn page_csp_allows_wasm_only_for_workbench_static_dir() {
        let web_policy = page_csp("dist/web");
        assert!(web_policy.contains("script-src 'self';"));
        assert!(!web_policy.contains("'wasm-unsafe-eval'"));

        let workbench_policy = page_csp("dist/workbench");
        assert!(workbench_policy.contains("script-src 'self' 'wasm-unsafe-eval';"));
        assert!(!workbench_policy.contains("'unsafe-eval';"));
    }

    fn peer_addr() -> SocketAddr {
        SocketAddr::from(([127, 0, 0, 1], 4318))
    }

    async fn send(
        state: &Arc<State>,
        method: &str,
        uri: &str,
        extra_headers: &[(&str, &str)],
        body: Vec<u8>,
    ) -> Response {
        let mut builder = Request::builder().method(method).uri(uri);
        for (name, value) in extra_headers {
            builder = builder.header(*name, *value);
        }
        let req = builder.body(Body::from(body)).unwrap();
        handler(AxumState(state.clone()), ConnectInfo(peer_addr()), req).await
    }

    fn extract_session_cookie(response: &Response) -> String {
        response
            .headers()
            .get_all("set-cookie")
            .iter()
            .filter_map(|v| v.to_str().ok())
            .find_map(|raw| raw.split(';').next().filter(|p| p.starts_with("codesip_session=")))
            .expect("expected codesip_session cookie")
            .to_owned()
    }

    #[test]
    fn control_plane_allowlist_blocks_data_plane_and_unknown_api_routes() {
        let mut s = state();
        s.deploy_mode = "cloud_control_only".into();

        for allowed in [
            "/api/health",
            "/api/v1/system/capabilities",
            "/api/auth/wechat/status",
            "/api/status",
            "/api/auth/setup",
            "/api/auth/login",
            "/api/v1/auth/login",
            "/api/session",
            "/api/auth/logout",
        ] {
            assert!(is_control_plane_route(allowed), "expected allowlisted: {allowed}");
            assert!(check_deploy_mode(&s, allowed).is_ok(), "expected ok: {allowed}");
        }

        for blocked in [
            "/api/libraries",
            "/api/libraries/123",
            "/api/libraries/123/manifest",
            "/api/libraries/123/file",
            "/api/import",
            "/api/import/tree",
            "/api/demo",
            "/api/v1/sync/changes",
            "/api/v1/sync/push",
            "/api/v1/assets/check",
            "/api/v1/assets/upload",
            "/api/v1/assets/deadbeef",
            "/api/auth/wechat/callback",
            "/api/unknown",
        ] {
            assert!(!is_control_plane_route(blocked), "expected blocked: {blocked}");
            let err = check_deploy_mode(&s, blocked).unwrap_err();
            assert_eq!(err.0, 403, "expected 403 for {blocked}");
        }

        // Non-API paths are unaffected.
        assert!(check_deploy_mode(&s, "/").is_ok());
        assert!(check_deploy_mode(&s, "/assets/app.js").is_ok());

        // self_hosted allows all API routes.
        s.deploy_mode = "self_hosted".into();
        assert!(check_deploy_mode(&s, "/api/libraries").is_ok());
        assert!(check_deploy_mode(&s, "/api/v1/sync/changes").is_ok());
    }

    #[test]
    fn dispatch_enforces_deploy_mode_as_defense_in_depth() {
        let mut s = state();
        s.deploy_mode = "cloud_control_only".into();
        let conn = s.pool.get();
        let err = dispatch(
            &conn,
            &s,
            "POST",
            "/api/libraries?foo=bar",
            &HeaderMap::new(),
            br#"{"name":"blocked","kind":"notes"}"#,
            None,
        )
        .err()
        .expect("dispatch must reject data-plane route in cloud_control_only mode");
        assert_eq!(err.0, 403);
    }

    #[tokio::test]
    async fn cloud_control_only_allows_control_plane_and_blocks_data_plane() {
        let mut s = state();
        s.deploy_mode = "cloud_control_only".into();
        let state = Arc::new(s);
        let origin = "https://codesip-local.invalid";

        // Public control-plane endpoints work without auth.
        for path in [
            "/api/health",
            "/api/v1/system/capabilities",
            "/api/auth/wechat/status",
            "/api/status",
        ] {
            let resp = send(&state, "GET", path, &[("origin", origin)], vec![]).await;
            assert_eq!(resp.status(), StatusCode::OK, "GET {path} should succeed");
        }

        // Setup, login, v1 login, session succeed.
        let setup_body = serde_json::to_vec(&json!({
            "setupToken": "test-setup-token",
            "username": "alice",
            "password": "password1234"
        }))
        .unwrap();
        let setup_resp = send(
            &state,
            "POST",
            "/api/auth/setup",
            &[("origin", origin), ("content-type", "application/json")],
            setup_body,
        )
        .await;
        assert_eq!(setup_resp.status(), StatusCode::OK);

        let login_body = serde_json::to_vec(&json!({
            "username": "alice",
            "password": "password1234"
        }))
        .unwrap();
        let login_resp = send(
            &state,
            "POST",
            "/api/auth/login",
            &[("origin", origin), ("content-type", "application/json")],
            login_body.clone(),
        )
        .await;
        assert_eq!(login_resp.status(), StatusCode::OK);
        let cookie = extract_session_cookie(&login_resp);

        let v1_login_resp = send(
            &state,
            "POST",
            "/api/v1/auth/login",
            &[("origin", origin), ("content-type", "application/json")],
            login_body,
        )
        .await;
        assert_eq!(v1_login_resp.status(), StatusCode::OK);

        let session_resp = send(
            &state,
            "GET",
            "/api/session",
            &[("origin", origin), ("cookie", &cookie)],
            vec![],
        )
        .await;
        assert_eq!(session_resp.status(), StatusCode::OK);

        // Authenticated data-plane and unknown API routes must fail with 403
        // and preserve CORS and security headers.
        let data_plane_requests: &[(&str, &str, Vec<u8>)] = &[
            (
                "POST",
                "/api/libraries",
                serde_json::to_vec(&json!({"name": "INERT_MARKER", "kind": "notes"})).unwrap(),
            ),
            ("GET", "/api/libraries", vec![]),
            ("GET", "/api/libraries/lib-1/manifest", vec![]),
            ("DELETE", "/api/libraries/lib-1", vec![]),
            ("GET", "/api/v1/sync/changes", vec![]),
            (
                "POST",
                "/api/v1/sync/push",
                serde_json::to_vec(&json!({"records": []})).unwrap(),
            ),
            (
                "POST",
                "/api/v1/assets/check",
                serde_json::to_vec(&json!({"hashes": []})).unwrap(),
            ),
            ("POST", "/api/v1/assets/upload", b"not-even-multipart".to_vec()),
            ("GET", "/api/v1/assets/deadbeef", vec![]),
            ("POST", "/api/import", b"not-even-multipart".to_vec()),
            ("POST", "/api/import/tree", b"not-even-multipart".to_vec()),
            ("POST", "/api/demo", vec![]),
            ("GET", "/api/nonexistent-future-endpoint", vec![]),
        ];

        for (method, uri, body) in data_plane_requests {
            let mut hdrs = vec![("origin", origin), ("cookie", cookie.as_str())];
            if !body.is_empty() && !uri.contains("import") && !uri.contains("upload") {
                hdrs.push(("content-type", "application/json"));
            }
            let resp = send(&state, method, uri, &hdrs, body.clone()).await;
            assert_eq!(
                resp.status(),
                StatusCode::FORBIDDEN,
                "{method} {uri} must return 403 in cloud_control_only mode"
            );
            assert_eq!(
                header(resp.headers(), "access-control-allow-origin"),
                origin,
                "CORS origin header missing on 403 for {method} {uri}"
            );
            assert_eq!(
                header(resp.headers(), "access-control-allow-credentials"),
                "true"
            );
            assert_eq!(
                header(resp.headers(), "x-content-type-options"),
                "nosniff"
            );
            assert_eq!(header(resp.headers(), "cache-control"), "no-store");
        }

        // Verify no data-plane rows were persisted in SQLite.
        {
            let conn = state.pool.get();
            let lib_count: i64 = conn
                .query_row("SELECT COUNT(*) FROM libraries", [], |r| r.get(0))
                .unwrap();
            assert_eq!(lib_count, 0);
        }

        // Logout still succeeds.
        let logout_resp = send(
            &state,
            "POST",
            "/api/auth/logout",
            &[("origin", origin), ("cookie", &cookie)],
            vec![],
        )
        .await;
        assert_eq!(logout_resp.status(), StatusCode::OK);
    }

    #[tokio::test]
    async fn cloud_control_only_rejects_uploads_before_acquiring_permits() {
        let mut s = state();
        s.deploy_mode = "cloud_control_only".into();
        // Zero permits: if handle() tried to acquire upload or job permits, it would stall/503.
        s.uploads = Arc::new(tokio::sync::Semaphore::new(0));
        s.jobs = Arc::new(tokio::sync::Semaphore::new(0));
        let state = Arc::new(s);
        let origin = "https://codesip-local.invalid";

        for path in ["/api/import", "/api/import/tree", "/api/v1/assets/upload"] {
            let resp = tokio::time::timeout(
                Duration::from_secs(1),
                send(&state, "POST", path, &[("origin", origin)], vec![0u8; 1024]),
            )
            .await
            .expect("upload rejection must not block on permits");
            assert_eq!(resp.status(), StatusCode::FORBIDDEN);
        }
    }

    #[tokio::test]
    async fn self_hosted_mode_allows_control_plane_and_data_plane_routes() {
        let state = Arc::new(state());
        let origin = "https://codesip-local.invalid";

        let health = send(&state, "GET", "/api/health", &[("origin", origin)], vec![]).await;
        assert_eq!(health.status(), StatusCode::OK);

        let setup_body = serde_json::to_vec(&json!({
            "setupToken": "test-setup-token",
            "username": "bob",
            "password": "password1234"
        }))
        .unwrap();
        let setup_resp = send(
            &state,
            "POST",
            "/api/auth/setup",
            &[("origin", origin), ("content-type", "application/json")],
            setup_body,
        )
        .await;
        assert_eq!(setup_resp.status(), StatusCode::OK);
        let cookie = extract_session_cookie(&setup_resp);

        let create_resp = send(
            &state,
            "POST",
            "/api/libraries",
            &[
                ("origin", origin),
                ("cookie", &cookie),
                ("content-type", "application/json"),
            ],
            serde_json::to_vec(&json!({"name": "My Notes", "kind": "notes"})).unwrap(),
        )
        .await;
        assert_eq!(create_resp.status(), StatusCode::OK);

        let list_resp = send(
            &state,
            "GET",
            "/api/libraries",
            &[("origin", origin), ("cookie", &cookie)],
            vec![],
        )
        .await;
        assert_eq!(list_resp.status(), StatusCode::OK);

        let sync_resp = send(
            &state,
            "GET",
            "/api/v1/sync/changes",
            &[("origin", origin), ("cookie", &cookie)],
            vec![],
        )
        .await;
        assert_eq!(sync_resp.status(), StatusCode::OK);

        let conn = state.pool.get();
        let lib_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM libraries", [], |r| r.get(0))
            .unwrap();
        assert_eq!(lib_count, 1);
    }
}
