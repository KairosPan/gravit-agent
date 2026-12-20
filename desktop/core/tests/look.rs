use gravit_desktop_core::look::*;

fn expect() -> serde_json::Value {
    serde_json::from_str(include_str!("fixtures/expect.json")).unwrap()
}

#[test]
fn the_grounds_are_the_page_s() {
    let e = expect();
    assert_eq!(hex(GROUND_LIGHT), e["ground"]["light"].as_str().unwrap());
    assert_eq!(hex(GROUND_DARK), e["ground"]["dark"].as_str().unwrap());
}
