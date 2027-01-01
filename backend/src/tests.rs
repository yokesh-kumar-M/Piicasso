use super::*;
use axum::body::{Body, to_bytes};
use tower::ServiceExt;
#[tokio::test]
async fn policy_lifecycle() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join(format!("{}.json", "a".repeat(32)));
    let app = router(Arc::new(Service {
        pool: None,
        root: dir.path().into(),
        tenants: Default::default(),
        list: ["blocked value here".to_string()].into(),
        source: "custom",
        gateway: "Bearer internal".into(),
    }));
    let call = |url: &str, key: &str, body: Value| {
        let app = app.clone();
        let req = Request::post(url)
            .header("authorization", "Bearer internal")
            .header("x-workspace", "a".repeat(32))
            .header(
                "x-principal",
                if key == "Bearer reviewer" { "b" } else { "c" }.repeat(32),
            )
            .header(
                "x-role",
                match key {
                    "Bearer admin" => "owner",
                    "Bearer reviewer" => "reviewer",
                    "Bearer user" => "evaluation",
                    _ => "none",
                },
            )
            .header("content-type", "application/json")
            .body(Body::from(body.to_string()))
            .unwrap();
        async move {
            let resp = app.oneshot(req).await.unwrap();
            let status = resp.status();
            let bytes = to_bytes(resp.into_body(), 65536).await.unwrap();
            (
                status,
                serde_json::from_slice::<Value>(&bytes).unwrap_or_default(),
            )
        }
    };
    let update = json!({"expected":1,"reason":"Internal review","config":{"policy":{"minimum":16,"organization":true,"common":true},"terms":["Company"]}});
    let url = "/v1/changes";
    assert_eq!(
        call("/v1/policies", "Bearer admin", update.clone()).await.0,
        S::METHOD_NOT_ALLOWED
    );
    assert_eq!(
        call(url, "Bearer user", update.clone()).await.0,
        S::FORBIDDEN
    );
    assert_eq!(
        call(url, "Bearer reviewer", update.clone()).await.0,
        S::FORBIDDEN
    );
    assert_eq!(call(url, "Bearer admin", update.clone()).await.0, S::OK);
    assert_eq!(call(url, "Bearer admin", update).await.0, S::CONFLICT);
    assert_eq!(Store::open(path.clone()).unwrap().active().version, 1);
    let act = "/v1/changes/1/approve";
    let body = json!({"comment":"Reviewed"});
    assert_eq!(
        call(act, "Bearer admin", body.clone()).await.0,
        S::FORBIDDEN
    );
    assert_eq!(
        call(act, "Bearer reviewer", json!({"comment":"   "}))
            .await
            .0,
        S::UNPROCESSABLE_ENTITY
    );
    assert_eq!(call(act, "Bearer reviewer", body.clone()).await.0, S::OK);
    assert_eq!(call(act, "Bearer reviewer", body).await.0, S::CONFLICT);
    assert_eq!(Store::open(path.clone()).unwrap().active().version, 2);
    for (value, code) in [
        ("short", "MIN_LENGTH"),
        ("blocked value here", "BLOCKLIST"),
        ("our company policy", "ORG_CONTEXT"),
        ("a long unique example", "PASS"),
        ("12345678901234e\u{301}", "MIN_LENGTH"),
    ] {
        let (status, out) = call(
            "/v1/policy/evaluate",
            "Bearer user",
            json!({"password":value}),
        )
        .await;
        assert_eq!(status, S::OK);
        assert_eq!(out["code"], code);
        assert!(!out.to_string().contains(value));
        assert!(!fs::read_to_string(&path).unwrap().contains(value));
    }
    let (status, _) = call(
        "/v1/policy/evaluate",
        "Bearer user",
        json!({"password":"x","extra":true}),
    )
    .await;
    assert_eq!(status, S::UNPROCESSABLE_ENTITY);
    let (_, sample) = call(
        "/v1/simulations",
        "",
        json!({"minimum":15,"organization":true,"common":true}),
    )
    .await;
    assert_eq!(sample["results"].as_array().unwrap().len(), 12);
}
