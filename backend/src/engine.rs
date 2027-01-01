use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use unicode_normalization::UnicodeNormalization;
use zeroize::Zeroizing;

#[derive(Clone, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct Policy {
    pub minimum: u16,
    pub common: bool,
    pub organization: bool,
}
#[derive(Clone, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct Config {
    pub policy: Policy,
    pub terms: Vec<String>,
}

impl Config {
    pub fn valid(&self) -> bool {
        (8..=128).contains(&self.policy.minimum)
            && self.terms.len() <= 64
            && (!self.policy.organization || !self.terms.is_empty())
            && self.terms.iter().all(|s| {
                s.trim() == s
                    && (2..=64).contains(&s.chars().count())
                    && !s.chars().any(char::is_control)
            })
    }
}
#[derive(Serialize)]
pub struct Verdict {
    pub decision: &'static str,
    pub code: &'static str,
    pub reason: String,
}
pub type List = HashSet<String>;
pub fn decide(cfg: &Config, list: &List, input: &str, sample: bool) -> Verdict {
    let normalized = Zeroizing::new(input.nfc().collect::<String>());
    let n = normalized.chars().count();
    let p = &cfg.policy;
    let (decision, code, reason) = if n < usize::from(p.minimum) {
        (
            "Block",
            "MIN_LENGTH",
            if sample {
                format!("{n} characters · requires {}", p.minimum)
            } else {
                format!("Use at least {} characters.", p.minimum)
            },
        )
    } else if p.common && list.contains(normalized.as_str()) {
        (
            "Block",
            "BLOCKLIST",
            if sample {
                "Exact sample blocklist match"
            } else {
                "Choose a value outside the local blocklist."
            }
            .into(),
        )
    } else if p.organization && {
        let folded = Zeroizing::new(normalized.to_lowercase());
        cfg.terms
            .iter()
            .any(|t| folded.contains(&t.nfc().collect::<String>().to_lowercase()))
    } {
        (
            "Review",
            "ORG_CONTEXT",
            if sample {
                "Contains the sample company name"
            } else {
                "Contains an organization term. Choose an unrelated phrase."
            }
            .into(),
        )
    } else {
        (
            "Allow",
            "PASS",
            if sample {
                format!("{n} characters · passes enabled checks")
            } else {
                "Passes enabled policy checks.".into()
            },
        )
    };
    Verdict {
        decision,
        code,
        reason,
    }
}

pub fn simulate(policy: Policy) -> serde_json::Value {
    let cfg = Config {
        policy,
        terms: vec!["Orchid".into()],
    };
    let list = ["sample list entry", "another sample entry", "12345678"]
        .into_iter()
        .map(String::from)
        .collect();
    let examples: Vec<(String, String)> =
        serde_json::from_str(include_str!("examples.json")).expect("embedded fixtures");
    let results: Vec<_> = examples
        .iter()
        .map(|(label, value)| {
            let v = decide(&cfg, &list, value, true);
            serde_json::json!({"label":label,"decision":v.decision,"reason":v.reason})
        })
        .collect();
    serde_json::json!({"policy":cfg.policy,"results":results})
}
