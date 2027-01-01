mod engine;
mod store;
use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, Request, State, rejection::JsonRejection},
    http::{StatusCode as S, header},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use engine::{Config, List, Policy};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    env, fs,
    path::PathBuf,
    sync::{Arc, RwLock},
};
use store::Store;
use subtle::ConstantTimeEq;
use unicode_normalization::UnicodeNormalization;
use zeroize::Zeroizing;

use std::sync::atomic::{AtomicU64, Ordering::Relaxed};
static REQUESTS: AtomicU64 = AtomicU64::new(0);
static FAILURES: AtomicU64 = AtomicU64::new(0);
static MICROS: AtomicU64 = AtomicU64::new(0);

async fn observe(req: Request, next: Next) -> Response {
    let start = std::time::Instant::now();
    let result = next.run(req).await;
    REQUESTS.fetch_add(1, Relaxed);
    if result.status().is_server_error() {
        FAILURES.fetch_add(1, Relaxed);
    }
    MICROS.fetch_add(start.elapsed().as_micros() as u64, Relaxed);
    result
}

async fn ready(State(app): State<App>) -> ResultJson {
    if let Some(pool) = app.pool.clone() {
        let ok = tokio::task::spawn_blocking(move || {
            pool.get()
                .ok()?
                .query("SELECT revision FROM policies LIMIT 0", &[])
                .ok()
        })
        .await;
        if !matches!(ok, Ok(Some(_))) {
            return Err(S::SERVICE_UNAVAILABLE);
        }
    }
    Ok(Json(
        json!({"service":"piicasso","version":env!("CARGO_PKG_VERSION")}),
    ))
}

async fn metrics(State(app): State<App>) -> String {
    let pool = app.pool.as_ref().map(|p| p.state());
    format!(
        "piicasso_policy_requests_total {}\npiicasso_policy_failures_total {}\npiicasso_policy_duration_seconds_total {}\npiicasso_policy_pool_connections {}\npiicasso_policy_pool_idle {}\n",
        REQUESTS.load(Relaxed),
        FAILURES.load(Relaxed),
        MICROS.load(Relaxed) as f64 / 1e6,
        pool.as_ref().map_or(0, |s| s.connections),
        pool.as_ref().map_or(0, |s| s.idle_connections)
    )
}

fn secret(name: &str) -> std::io::Result<String> {
    if let Some(path) = env::var_os(format!("{name}_FILE")) {
        if env::var_os(name).is_some() {
            return Err(std::io::Error::other("Ambiguous secret configuration"));
        }
        return Ok(fs::read_to_string(path)?.trim().to_owned());
    }
    env::var(name).map_err(|_| std::io::Error::other("Missing service secret"))
}

type Tenant = Arc<RwLock<Store>>;
struct Service {
    pool: Option<store::Pool>,
    root: PathBuf,
    tenants: std::sync::Mutex<std::collections::HashMap<String, Tenant>>,
    list: List,
    source: &'static str,
    gateway: String,
}
type App = Arc<Service>;
type ResultJson = Result<Json<Value>, S>;
fn identifier(req: &Request, key: &str) -> Option<String> {
    let raw = req.headers().get(key)?.to_str().ok()?;
    (raw.len() == 32
        && raw
            .bytes()
            .all(|b| b.is_ascii_digit() || matches!(b, b'a'..=b'f')))
    .then(|| raw.into())
}
async fn guard(State(app): State<App>, mut req: Request, next: Next) -> Response {
    let path = req.uri().path();
    if path != "/v1/simulations" && path != "/healthz" {
        let token = req
            .headers()
            .get(header::AUTHORIZATION)
            .map(|v| v.as_bytes())
            .unwrap_or_default();
        if !bool::from(token.ct_eq(app.gateway.as_bytes())) {
            return S::UNAUTHORIZED.into_response();
        }
        let (Some(tenant), Some(uid)) = (
            identifier(&req, "x-workspace"),
            identifier(&req, "x-principal"),
        ) else {
            return S::FORBIDDEN.into_response();
        };
        let role = req
            .headers()
            .get("x-role")
            .and_then(|v| v.to_str().ok())
            .unwrap_or("");
        let allowed = match role {
            "owner" | "author" => true,
            "reviewer" | "viewer" => {
                req.method() == "GET" || role == "reviewer" && path.starts_with("/v1/changes/")
            }
            "evaluation" => path == "/v1/policy/evaluate",
            _ => false,
        };
        if !allowed {
            return S::FORBIDDEN.into_response();
        }
        let actor = Actor(role.into(), uid);
        let db = if let Some(pool) = app.pool.clone() {
            let Ok(Some(store)) =
                tokio::task::spawn_blocking(move || Store::load(pool, tenant)).await
            else {
                return S::SERVICE_UNAVAILABLE.into_response();
            };
            Arc::new(RwLock::new(store))
        } else {
            let Ok(mut stores) = app.tenants.lock() else {
                return S::SERVICE_UNAVAILABLE.into_response();
            };
            match stores.entry(tenant) {
                std::collections::hash_map::Entry::Occupied(e) => e.get().clone(),
                std::collections::hash_map::Entry::Vacant(e) => {
                    let Ok(store) = Store::open(app.root.join(format!("{}.json", e.key()))) else {
                        return S::SERVICE_UNAVAILABLE.into_response();
                    };
                    e.insert(Arc::new(RwLock::new(store))).clone()
                }
            }
        };
        req.extensions_mut().insert(actor);
        req.extensions_mut().insert(db);
    }
    let mut response = next.run(req).await;
    response.headers_mut().insert(
        header::CACHE_CONTROL,
        header::HeaderValue::from_static("no-store"),
    );
    response
}
fn decode<T>(input: Result<Json<T>, JsonRejection>) -> Result<T, S> {
    input.map(|Json(v)| v).map_err(|e| e.status())
}
async fn simulate(body: Result<Json<Policy>, JsonRejection>) -> ResultJson {
    let p = decode(body)?;
    if !(8..=32).contains(&p.minimum) {
        return Err(S::UNPROCESSABLE_ENTITY);
    }
    Ok(Json(engine::simulate(p)))
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Input {
    password: String,
}
async fn evaluate(
    State(app): State<App>,
    axum::Extension(store): axum::Extension<Tenant>,
    body: Result<Json<Input>, JsonRejection>,
) -> ResultJson {
    let password = Zeroizing::new(decode(body)?.password);
    if password.is_empty() || password.len() > 4096 {
        return Err(S::UNPROCESSABLE_ENTITY);
    }
    let rev = store
        .read()
        .map_err(|_| S::SERVICE_UNAVAILABLE)?
        .active()
        .clone();
    let verdict = engine::decide(&rev.config, &app.list, &password, false);
    Ok(Json(
        json!({"version":rev.version,"decision":verdict.decision,"code":verdict.code,"reason":verdict.reason}),
    ))
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Preview {
    expected: u64,
    policy: Policy,
    candidates: Vec<String>,
}

async fn preview(
    State(app): State<App>,
    axum::Extension(db): axum::Extension<Tenant>,
    body: Result<Json<Preview>, JsonRejection>,
) -> ResultJson {
    let Preview {
        expected,
        policy,
        candidates,
    } = decode(body)?;
    let candidates = Zeroizing::new(candidates);
    let live = db
        .read()
        .map_err(|_| S::SERVICE_UNAVAILABLE)?
        .active()
        .clone();
    if live.version != expected {
        return Err(S::CONFLICT);
    }
    let proposed = Config {
        policy,
        terms: live.config.terms.clone(),
    };
    if !proposed.valid()
        || !(1..=12).contains(&candidates.len())
        || candidates.iter().any(|v| v.is_empty() || v.len() > 4096)
    {
        return Err(S::UNPROCESSABLE_ENTITY);
    }
    // Both decisions use the same revision and server blocklist. Never persist
    // inputs, identifiers derived from them, or caller-provided labels.
    let results: Vec<_> = candidates
        .iter()
        .enumerate()
        .map(|(i, value)| {
            let before = engine::decide(&live.config, &app.list, value, false);
            let after = engine::decide(&proposed, &app.list, value, false);
            json!({"label": format!("Candidate {:02}", i+1), "live":before.decision,
            "decision":after.decision, "reason":after.reason})
        })
        .collect();
    Ok(Json(
        json!({"version":live.version,"policy":proposed.policy,"results":results}),
    ))
}
async fn policies(
    State(app): State<App>,
    axum::Extension(db): axum::Extension<Tenant>,
) -> ResultJson {
    let store = db.read().map_err(|_| S::SERVICE_UNAVAILABLE)?;
    Ok(Json(
        json!({"revisions":store.data.history.iter().rev().take(20).collect::<Vec<_>>(),"blocklistSize":app.list.len(),"source":app.source}),
    ))
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Update {
    expected: u64,
    config: Config,
    reason: String,
}
#[derive(Clone)]
struct Actor(String, String);
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Decision {
    comment: String,
}
async fn write(
    app: Tenant,
    f: impl FnOnce(&mut Store) -> Result<store::Change, S> + Send + 'static,
) -> ResultJson {
    tokio::task::spawn_blocking(move || {
        let mut db = app.write().map_err(|_| S::SERVICE_UNAVAILABLE)?;
        Ok(Json(json!(f(&mut db)?)))
    })
    .await
    .map_err(|_| S::SERVICE_UNAVAILABLE)?
}
async fn propose(
    axum::Extension(app): axum::Extension<Tenant>,
    axum::Extension(actor): axum::Extension<Actor>,
    body: Result<Json<Update>, JsonRejection>,
) -> ResultJson {
    if !matches!(actor.0.as_str(), "author" | "owner") {
        return Err(S::FORBIDDEN);
    }
    let u = decode(body)?;
    write(app, move |s| {
        s.propose(u.expected, u.config, u.reason, actor.1)
    })
    .await
}
async fn resolve(
    axum::Extension(app): axum::Extension<Tenant>,
    axum::Extension(actor): axum::Extension<Actor>,
    axum::extract::Path((id, action)): axum::extract::Path<(u64, String)>,
    body: Result<Json<Decision>, JsonRejection>,
) -> ResultJson {
    let d = decode(body)?;
    write(app, move |s| {
        s.resolve(id, &actor.0, &actor.1, &action, d.comment)
    })
    .await
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Page {
    before: Option<u64>,
    status: Option<store::Status>,
}
async fn changes(
    axum::Extension(app): axum::Extension<Tenant>,
    axum::extract::Query(q): axum::extract::Query<Page>,
) -> ResultJson {
    let db = app.read().map_err(|_| S::SERVICE_UNAVAILABLE)?;
    let mut items: Vec<_> = db
        .data
        .changes
        .iter()
        .rev()
        .filter(|c| {
            q.before.is_none_or(|id| c.id < id) && q.status.as_ref().is_none_or(|s| *s == c.status)
        })
        .take(21)
        .collect();
    let next = if items.len() > 20 {
        items.pop();
        Some(items[19].id)
    } else {
        None
    };
    Ok(Json(
        json!({"items":items,"next":next,"active":db.active().version,"pending":db.data.changes.iter().filter(|c|c.status==store::Status::Pending).count()}),
    ))
}
fn router(app: App) -> Router {
    Router::new()
        .route("/healthz", get(ready))
        .route("/v1/simulations", post(simulate))
        .route("/v1/policy/evaluate", post(evaluate))
        .route("/v1/policy/preview", post(preview))
        .route("/v1/policies", get(policies))
        .route("/v1/changes", get(changes).post(propose))
        .route("/v1/changes/{id}/{action}", post(resolve))
        .layer(DefaultBodyLimit::max(32768))
        .layer(middleware::from_fn_with_state(app.clone(), guard))
        .layer(tower::limit::ConcurrencyLimitLayer::new(64))
        .layer(middleware::from_fn(observe))
        .with_state(app)
}
fn connect() -> std::io::Result<store::Pool> {
    let err = || std::io::Error::other("PostgreSQL configuration or connection failed");
    let url = secret("PIICASSO_DATABASE_URL")?;
    let mut config = url.parse::<postgres::Config>().map_err(|_| err())?;
    if config.get_ssl_mode() != postgres::config::SslMode::Require
        && (env::var("NODE_ENV").as_deref() == Ok("production")
            || !matches!(config.get_hosts(),[postgres::config::Host::Tcp(host)] if host=="127.0.0.1"))
    {
        return Err(err());
    }
    config
        .connect_timeout(std::time::Duration::from_secs(4))
        .options("-c statement_timeout=6000");
    let mut builder = native_tls::TlsConnector::builder();
    if let Some(path) = env::var_os("PIICASSO_DB_CA_FILE") {
        let cert = native_tls::Certificate::from_pem(&fs::read(path)?).map_err(|_| err())?;
        builder.add_root_certificate(cert);
    }
    let tls = postgres_native_tls::MakeTlsConnector::new(builder.build().map_err(|_| err())?);
    let manager = r2d2_postgres::PostgresConnectionManager::new(config, tls);
    let pool = r2d2::Pool::builder()
        .max_size(12)
        .min_idle(Some(1))
        .connection_timeout(std::time::Duration::from_secs(5))
        .build(manager)
        .map_err(|_| err())?;
    pool.get()
        .map_err(|_| err())?
        .query("SELECT revision FROM policies LIMIT 0", &[])
        .map_err(|_| err())?;
    Ok(pool)
}
#[tokio::main]
async fn main() -> std::io::Result<()> {
    let root = PathBuf::from(env::var_os("PIICASSO_DATA").unwrap_or_else(|| ".piicasso".into()));
    fs::create_dir_all(&root)?;
    let lock = fs::File::create(root.join("instance.lock"))?;
    lock.try_lock()
        .map_err(|_| std::io::Error::other("Data directory already in use"))?;
    let key = |name: &str| -> std::io::Result<String> {
        let raw = if env::var_os("PIICASSO_GATEWAY_KEY_FILE").is_some() {
            secret("PIICASSO_GATEWAY_KEY")?
        } else {
            fs::read_to_string(root.join(name))?
        };
        let value = raw.trim();
        if value.len() != 64 || !value.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Err(std::io::Error::other("Invalid access key"));
        }
        Ok(format!("Bearer {value}"))
    };
    let gateway = key("gateway.key")?;
    let ten_root = root.join("tenants");
    fs::create_dir_all(&ten_root)?;
    let (text, source) = match env::var_os("PIICASSO_BLOCKLIST") {
        Some(path) => (fs::read_to_string(path)?, "custom"),
        None => (include_str!("starter.txt").to_string(), "starter"),
    };
    let list: List = text
        .lines()
        .filter(|s| !s.is_empty())
        .map(|s| s.nfc().collect())
        .collect();
    if list.is_empty() {
        return Err(std::io::Error::other("Empty blocklist"));
    }
    let pool = tokio::task::spawn_blocking(connect).await??;
    let app = Arc::new(Service {
        pool: Some(pool),
        root: ten_root,
        tenants: Default::default(),
        list,
        source,
        gateway,
    });
    if let Ok(addr) = env::var("PIICASSO_POLICY_METRICS") {
        let socket = tokio::net::TcpListener::bind(addr).await?;
        let telemetry = Router::new()
            .route("/metrics", get(metrics))
            .with_state(app.clone());
        tokio::spawn(async move {
            if axum::serve(socket, telemetry).await.is_err() {
                eprintln!("Metrics service stopped")
            }
        });
    }
    let port = env::var("PIICASSO_PORT")
        .unwrap_or_else(|_| "8788".into())
        .parse::<u16>()
        .map_err(|_| std::io::Error::other("Invalid port"))?;
    let listener = tokio::net::TcpListener::bind(("127.0.0.1", port)).await?;
    println!("PIIcasso 0.5 • http://127.0.0.1:{port}");
    axum::serve(listener, router(app))
        .with_graceful_shutdown(async {
            let _ = tokio::signal::ctrl_c().await;
        })
        .await
}
#[cfg(test)]
mod tests;
