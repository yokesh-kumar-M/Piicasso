use crate::engine::{Config, Policy};
use axum::http::StatusCode as S;
use serde::{Deserialize, Serialize};
use std::{
    fs, io,
    path::PathBuf,
    time::{SystemTime, UNIX_EPOCH},
};
use tempfile::NamedTempFile;

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}
#[derive(Clone, Serialize, Deserialize)]
pub struct Revision {
    pub version: u64,
    pub created: u64,
    pub config: Config,
}
#[derive(Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Status {
    Pending,
    Approved,
    Rejected,
    Withdrawn,
    Superseded,
}
#[derive(Clone, Serialize, Deserialize)]
pub struct Resolution {
    pub actor: String,
    pub at: u64,
    pub comment: String,
    pub version: Option<u64>,
}
#[derive(Clone, Serialize, Deserialize)]
pub struct Change {
    pub id: u64,
    pub base: u64,
    pub author: String,
    pub created: u64,
    pub reason: String,
    pub before: Config,
    pub proposed: Config,
    pub status: Status,
    pub resolution: Option<Resolution>,
}
#[derive(Serialize, Deserialize, Clone)]
pub struct State {
    pub history: Vec<Revision>,
    pub changes: Vec<Change>,
}
pub type Pool =
    r2d2::Pool<r2d2_postgres::PostgresConnectionManager<postgres_native_tls::MakeTlsConnector>>;
pub struct Store {
    pg: Option<(Pool, String, i64)>,
    path: PathBuf,
    pub data: State,
}
impl Store {
    pub fn open(path: PathBuf) -> io::Result<Self> {
        let data = match fs::read(&path) {
            Ok(bytes) => {
                #[derive(Deserialize)]
                #[serde(untagged)]
                enum Disk {
                    Current(State),
                    Legacy(Vec<Revision>),
                }
                match serde_json::from_slice(&bytes)? {
                    Disk::Current(d) => d,
                    Disk::Legacy(history) => State {
                        history,
                        changes: vec![],
                    },
                }
            }
            Err(e) if e.kind() == io::ErrorKind::NotFound => {
                let store = Self {
                    pg: None,
                    path,
                    data: Self::initial(),
                };
                store.persist(&store.data)?;
                return Ok(store);
            }
            Err(e) => return Err(e),
        };
        Self::validate(&data)?;
        Ok(Self {
            pg: None,
            path,
            data,
        })
    }
    fn initial() -> State {
        let first = Revision {
            version: 1,
            created: now(),
            config: Config {
                policy: Policy {
                    minimum: 15,
                    common: true,
                    organization: false,
                },
                terms: vec![],
            },
        };
        State {
            history: vec![first],
            changes: vec![],
        }
    }
    pub fn load(pool: Pool, wid: String) -> Option<Self> {
        let mut c = pool.get().ok()?;
        let read = "SELECT state,revision FROM policies WHERE wid=$1";
        let row = match c.query_opt(read, &[&wid]).ok()? {
            Some(r) => r,
            None => {
                c.execute(
                    "INSERT INTO policies(wid,state) VALUES ($1,$2) ON CONFLICT DO NOTHING",
                    &[&wid, &serde_json::to_value(Self::initial()).ok()?],
                )
                .ok()?;
                c.query_one(read, &[&wid]).ok()?
            }
        };
        let data: State = serde_json::from_value(row.get(0)).ok()?;
        Self::validate(&data).ok()?;
        Some(Self {
            pg: Some((pool, wid, row.get(1))),
            path: PathBuf::new(),
            data,
        })
    }
    fn validate(data: &State) -> io::Result<()> {
        if data.history.is_empty()
            || data
                .history
                .iter()
                .enumerate()
                .any(|(i, r)| !r.config.valid() || r.version != i as u64 + 1)
            || data.changes.iter().enumerate().any(|(i, c)| {
                c.id != i as u64 + 1
                    || c.base == 0
                    || data
                        .history
                        .get(c.base.saturating_sub(1) as usize)
                        .is_none_or(|r| r.config != c.before)
                    || !c.proposed.valid()
                    || !principal(&c.author)
                    || c.proposed == c.before
                    || match (&c.status, &c.resolution) {
                        (Status::Pending, None) => c.base != data.history.len() as u64,
                        (Status::Approved, Some(r)) => {
                            (!principal(&r.actor) || r.actor == c.author)
                                || r.version != Some(c.base + 1)
                                || data
                                    .history
                                    .get(c.base as usize)
                                    .is_none_or(|v| v.config != c.proposed)
                        }
                        (Status::Rejected, Some(r)) => {
                            (!principal(&r.actor) || r.actor == c.author) || r.version.is_some()
                        }
                        (Status::Withdrawn, Some(r)) => r.actor != c.author || r.version.is_some(),
                        (Status::Superseded, Some(r)) => {
                            r.actor != "system" || c.base >= data.history.len() as u64
                        }
                        _ => true,
                    }
            })
        {
            return Err(io::Error::other("Invalid governance history"));
        }
        Ok(())
    }
    fn persist(&self, next: &State) -> io::Result<()> {
        let mut tmp = NamedTempFile::new_in(self.path.parent().unwrap())?;
        serde_json::to_writer(&mut tmp, next)?;
        tmp.as_file().sync_all()?;
        tmp.persist(&self.path)?;
        Ok(())
    }
    pub fn active(&self) -> &Revision {
        self.data.history.last().expect("initialized store")
    }
    // Commit the proposal, disposition and active revision as one durable snapshot.
    fn commit(&mut self, next: State, id: usize) -> Result<Change, S> {
        if let Some((pool, wid, revision)) = &self.pg {
            let unavailable = |_| S::SERVICE_UNAVAILABLE;
            let mut c = pool.get().map_err(|_| S::SERVICE_UNAVAILABLE)?;
            let mut tx = c.transaction().map_err(unavailable)?;
            let doc = serde_json::to_value(&next).map_err(|_| S::INTERNAL_SERVER_ERROR)?;
            if tx
                .execute(
                    "UPDATE policies SET state=$1,revision=revision+1 WHERE wid=$2 AND revision=$3",
                    &[&doc, wid, revision],
                )
                .map_err(unavailable)?
                != 1
            {
                return Err(S::CONFLICT);
            }
            for change in next.changes.iter().filter(|x| {
                x.id == id as u64 + 1
                    || self
                        .data
                        .changes
                        .get(x.id as usize - 1)
                        .is_some_and(|old| old.status != x.status)
            }) {
                let actor = change
                    .resolution
                    .as_ref()
                    .map_or(&change.author, |r| &r.actor);
                let action = match change.status {
                    Status::Pending => "policy proposed",
                    Status::Rejected => "policy rejected",
                    Status::Withdrawn => "policy withdrawn",
                    Status::Approved => "policy approved",
                    Status::Superseded => "policy superseded",
                };
                tx.execute("INSERT INTO audit(wid,uid,event,detail,at) VALUES ($1,$2,$3,$4,(extract(epoch FROM clock_timestamp())*1000)::bigint)",&[wid,actor,&action,&format!("#{}",change.id)]).map_err(unavailable)?;
            }
            tx.commit().map_err(unavailable)?;
        } else {
            self.persist(&next).map_err(|_| S::SERVICE_UNAVAILABLE)?;
        }
        self.data = next;
        Ok(self.data.changes[id].clone())
    }
    pub fn propose(
        &mut self,
        expected: u64,
        config: Config,
        reason: String,
        author: String,
    ) -> Result<Change, S> {
        if expected != self.active().version {
            return Err(S::CONFLICT);
        }
        if !config.valid() || config == self.active().config || !valid_note(&reason) {
            return Err(S::UNPROCESSABLE_ENTITY);
        }
        if self
            .data
            .changes
            .iter()
            .any(|c| c.status == Status::Pending && c.proposed == config)
        {
            return Err(S::CONFLICT);
        }
        let mut next = self.data.clone();
        let idx = next.changes.len();
        next.changes.push(Change {
            id: idx as u64 + 1,
            base: expected,
            author,
            created: now(),
            reason,
            before: self.active().config.clone(),
            proposed: config,
            status: Status::Pending,
            resolution: None,
        });
        self.commit(next, idx)
    }
    pub fn resolve(
        &mut self,
        id: u64,
        role: &str,
        actor: &str,
        action: &str,
        comment: String,
    ) -> Result<Change, S> {
        if !valid_note(&comment) {
            return Err(S::UNPROCESSABLE_ENTITY);
        }
        let idx = id.checked_sub(1).ok_or(S::NOT_FOUND)? as usize;
        let c = self.data.changes.get(idx).ok_or(S::NOT_FOUND)?;
        let status = match (action, role) {
            ("approve", "reviewer") if c.author != actor => Status::Approved,
            ("reject", "reviewer") if c.author != actor => Status::Rejected,
            ("withdraw", "owner" | "author") if c.author == actor => Status::Withdrawn,
            _ => return Err(S::FORBIDDEN),
        };
        if c.status != Status::Pending || c.base != self.active().version {
            return Err(S::CONFLICT);
        }
        let mut next = self.data.clone();
        let at = now();
        let mut version = None;
        if status == Status::Approved {
            let v = c.base + 1;
            version = Some(v);
            next.history.push(Revision {
                version: v,
                created: at,
                config: c.proposed.clone(),
            });
            for other in &mut next.changes {
                if other.id != id && other.status == Status::Pending {
                    other.status = Status::Superseded;
                    other.resolution = Some(Resolution {
                        actor: "system".into(),
                        at,
                        comment: format!("Request #{id} activated v{v}."),
                        version: None,
                    });
                }
            }
        }
        next.changes[idx].status = status;
        next.changes[idx].resolution = Some(Resolution {
            actor: actor.into(),
            at,
            comment,
            version,
        });
        self.commit(next, idx)
    }
}
fn valid_note(s: &str) -> bool {
    (3..=500).contains(&s.trim().chars().count())
        && s.chars().count() <= 500
        && !s.chars().any(char::is_control)
}

fn principal(s: &str) -> bool {
    s.len() == 32 && s.bytes().all(|b| b.is_ascii_hexdigit())
}
