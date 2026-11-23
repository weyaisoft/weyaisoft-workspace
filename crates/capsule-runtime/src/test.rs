// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0008 REQ-0009 REQ-0010 REQ-0015 REQ-0024 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 ARC-0013 IMP-0011
//! Isolated test capsules reuse ordinary evaluation, flow, admission and effect completion.
use crate::{admit, natural, s, Input, Inputs, Outs, PortKey, Runtime, Session, Value};
use serde_json::{json, Value as Json};
use std::collections::BTreeMap;

#[derive(Clone)]
pub(crate) struct Reply {
    pub outputs: Json,
    pub error: Option<String>,
    pub at: Option<i64>,
}
impl Reply {
    pub fn result(&self) -> Result<&Json, (&str, &str)> {
        self.error.as_deref().map_or(Ok(&self.outputs), |code| Err((code,"the declared effect stub failed")))
    }
}
pub(crate) struct Test {
    pub bindings: BTreeMap<PortKey, Input>,
    responses: BTreeMap<String, Reply>,
    outcomes: Vec<(String, Json, Json)>,
    /// Each set step's variable and value, in the order the runs set them.
    writes: Vec<(String, Runtime)>,
    stubbed: Vec<String>,
    mismatches: Vec<Json>,
    refusal: Option<Json>,
}
impl Test {
    fn mismatch(&mut self, kind: &str, subject: &str, expected: Json, actual: Json) {
        self.mismatches.push(json!({"kind":kind,"subject":subject,"expected":expected,"actual":actual}));
    }
    pub fn snapshot(&mut self, id: &str, port: &str) -> Option<Input> {
        let input = self.bindings.get(&(id.into(),port.into())).cloned();
        if input.is_none() {
            self.mismatch("snapshot",&format!("{id}#{port}"),json!("fixed binding snapshot"),json!("missing"));
        }
        input
    }
    pub fn outcome(&mut self, id: &str, exit: Option<&str>, code: Option<&str>) {
        self.outcomes.push((id.into(),json!(exit),json!(code)));
    }
    fn compare(&mut self, target: &str, expect: &Json, outputs: &Outs, verdict: Option<&Runtime>, failure: Option<&Runtime>, image: &crate::Image) {
        for (port, expected) in crate::entries(&expect["outputs"]) {
            let actual = outputs.get(port);
            let ty = image.ports(target).iter().find(|p| !p.input && p.name == *port).map(|p| &p.value_type);
            let equal = ty.map(|ty| admit(ty,&input(ty,expected))).as_ref()
                .is_some_and(|expected| matches!(expected,Runtime::Known(_)) && actual == Some(expected));
            if !equal { self.mismatch("output",port,expected.clone(),actual.map(plain).unwrap_or(json!("not_produced"))); }
        }
        let code = match failure { Some(Runtime::Error { code,.. }) => json!(code), _ => Json::Null };
        // A step may explicitly expect an uncaught error without repeating it at the component level.
        let covered = expect.get("error_code").is_none() && !code.is_null()
            && crate::list(&expect["exits"]).iter().any(|e| e["error_code"] == code);
        if !covered && code != expect["error_code"] { self.mismatch("error_code",target,expect["error_code"].clone(),code); }
        if let Some(expected) = expect.get("verdict") {
            let actual = verdict.map(plain).unwrap_or(json!("not_produced"));
            if &actual != expected { self.mismatch("verdict",target,expected.clone(),actual); }
        }
    }
    /// Each named variable's last value from a set step, in any run, against its expected value as the variable's type
    /// reads it.
    fn compare_writes(&mut self, expect: &Json, image: &crate::Image) {
        for (variable, expected) in crate::entries(&expect["writes"]) {
            let actual = self.writes.iter().rev().find(|(v,_)| v == variable).map(|(_,value)| value.clone());
            let ty = image.capsules.get(variable.as_str()).map(|c| &c.op["value_type"]);
            let equal = ty.map(|ty| admit(ty,&input(ty,expected))).is_some_and(|e| matches!(e,Runtime::Known(_)) && actual.as_ref() == Some(&e));
            if !equal { self.mismatch("write",variable,expected.clone(),actual.as_ref().map(plain).unwrap_or(json!("not_set"))); }
        }
    }
    fn compare_exits(&mut self, expect: &Json) {
        for expected in crate::list(&expect["exits"]) {
            let id = s(&expected["capsule"]);
            let actual: Vec<_> = self.outcomes.iter().filter(|(step,_,_)| step == id).cloned().collect();
            if actual.is_empty() {
                self.mismatch("exit",id,expected["exit"].clone(),json!("not_run"));
                if !expected["error_code"].is_null() { self.mismatch("error_code",id,expected["error_code"].clone(),json!("not_run")); }
            }
            for (_,exit,code) in actual {
                if exit != expected["exit"] { self.mismatch("exit",id,expected["exit"].clone(),exit); }
                if code != expected["error_code"] { self.mismatch("error_code",id,expected["error_code"].clone(),code); }
            }
        }
    }
}
fn plain(value: &Runtime) -> Json {
    match value { Runtime::Known(v) => v.to_json(), other => other.to_json() }
}
fn outputs(values: &Outs) -> Json { Json::Object(values.iter().map(|(p,v)| (p.clone(),plain(v))).collect()) }
fn input(ty: &Json, value: &Json) -> Input {
    if ty["kind"] == "signal" && value == &json!({"signal":true}) { Input::Value(Runtime::Known(Value::Signal)) }
    else { Input::Json(value.clone()) }
}
/// What a run handed its host: its effect requests and raised events, as a report lists them. An isolated run answers
/// both from stubs before they reach the run's lists, so a report that lists any shows a request escaped the stubs.
fn dispatched(effects: &[crate::Effect], emits: &[crate::Emit]) -> (Vec<Json>, Vec<Json>) {
    (effects.iter().map(|e| json!({"step":e.step,"action":e.action,"handler":e.handler,"ports":outputs(&e.ports),
        "needs_approval":e.needs_approval,"compensation_of":e.compensation_of})).collect(),
     emits.iter().map(|e| json!({"capsule":e.capsule,"event":e.event,"payload":outputs(&e.payload)})).collect())
}
fn refused(step: &str, reason: impl Into<String>) -> Json {
    json!({"status":"refused","refusal":{"step":step,"reason":reason.into()},"runs":[],"mismatches":[],"stubbed":[],"effects":[],"emits":[]})
}

impl Session<'_> {
    /// Execute an image's test declaration in a fresh session. No caller inputs, stored setting layers, state,
    /// shared writes or queue enter or leave it. Reports use declared JSON values, with pass/fail/refused status,
    /// named expected/actual mismatches, and ordered runs, step outcomes and consumed stubs. Its effects and emits
    /// are what every run actually handed its host; stubs answer reached effects and emits before that boundary, so
    /// both stay empty unless a request escapes them.
    pub fn run_test(&mut self, test_capsule: &str) -> Json {
        let image = self.image;
        let declaration = &image.json["capsules"][test_capsule]["declaration"]["test"];
        if !declaration.is_object() { return refused(test_capsule,"no test capsule with that id in the image"); }
        let target = s(&declaration["target"]["capsule"]);
        let Some(capsule) = image.capsules.get(target) else { return refused(target,"the test target is not in the image"); };
        if natural(&declaration["target"]["revision"]) != u64::try_from(capsule.revision).ok() {
            return refused(target,format!("{target}: test pins revision {}, image has revision {}",declaration["target"]["revision"],capsule.revision));
        }
        let script = image.scripts.contains_key(target);
        if !script && !image.programs.contains_key(target) { return refused(target,"test target is neither a program nor a script"); }
        if declaration["mode"] != "isolated" || declaration["effects"]["mode"] != "stub" { return refused(test_capsule,"tests require isolated inputs and stub effects"); }
        let mut test = Test { bindings: BTreeMap::new(), responses: BTreeMap::new(), outcomes: vec![], writes: vec![], stubbed: vec![], mismatches: vec![], refusal: None };
        for binding in crate::list(&declaration["bindings"]) {
            let id = s(&binding["capsule"]);
            let port = s(&binding["port"]);
            let Some(c) = image.capsules.get(id).filter(|c| c.bindings.contains_key(port)) else { return refused(id,format!("{id}#{port} is not a bound port")); };
            let Some(p) = c.ports.iter().find(|p| p.name == port) else { return refused(id,format!("unknown snapshot port {port}")); };
            let input = input(&p.value_type,&binding.get("value").cloned().unwrap_or_else(|| json!({"signal":true})));
            if let Runtime::Error { reason,.. } | Runtime::Unknown(reason) = admit(&p.value_type,&input) { return refused(id,reason); }
            if test.bindings.insert((id.into(),port.into()),input).is_some() { return refused(id,format!("duplicate snapshot for {port}")); }
        }
        for response in crate::list(&declaration["effects"]["responses"]) {
            let id = s(&response["capsule"]);
            let Some(c) = image.capsules.get(id).filter(|c| matches!(s(&c.op["name"]),"effect"|"emit")) else { return refused(id,"stub does not name an effect or emit"); };
            let error = response["error_code"].as_str().map(str::to_string);
            let exit = response["exit"].as_str();
            if (error.is_some() && exit.is_some()) || (error.is_none() && exit != (c.op["name"] == "effect").then_some("next")) {
                return refused(id,"stub exit and error do not describe this operation's result");
            }
            if let Err(e) = crate::script::recorded_payload(c.ports.iter().filter(|p| !p.input && !matches!(p.name.as_str(),"error_code"|"error_reason"))
                .map(|p| (p.name.as_str(),&p.value_type)),&response["outputs"]) { return refused(id,e.message); }
            let at = match response.get("at") {
                // Only an effect's completion is recorded; an emit is answered at once and has no completion to time.
                Some(_) if c.op["name"] != "effect" => return refused(id,"an emit stub cannot declare a completion time (at); only an effect stub may"),
                Some(value) => match crate::value::integer(value) {
                    Some(at) => Some(at),
                    None => return refused(id,"stub completion time must be whole safe milliseconds"),
                },
                None => None,
            };
            if test.responses.insert(id.into(),Reply { outputs: response["outputs"].clone(), error, at }).is_some() { return refused(id,"duplicate effect stub"); }
        }
        let mut inputs = Inputs::new();
        // test.schema.json can't name data.file_bytes in a JSON-schema length, so a file's bound is checked here, at
        // the world's value (REQ-0010).
        let file_bytes = image.world_limit("data.file_bytes").unwrap_or(u64::MAX);
        for file in crate::list(&declaration["files"]) {
            let file = file.as_str().unwrap_or_default();
            if file.len() as u64 > file_bytes {
                return refused(target, format!("a test file is {} bytes, more than data.file_bytes ({file_bytes})", file.len()));
            }
            inputs = inputs.file(file);
        }
        if let Some(recording) = declaration.get("recording").filter(|r| !r.is_null()) {
            let Some(at) = crate::value::integer(&recording["at"]) else { return refused(target,"test recording needs the run's start time (at)"); };
            inputs = inputs.at(at);
            if let Some(clock) = recording["clock"].as_array() {
                let Some(clock) = clock.iter().map(crate::value::integer).collect::<Option<Vec<_>>>() else {
                    return refused(target,"clock readings must be whole safe milliseconds");
                };
                inputs = inputs.clock(clock);
            }
            for event in crate::list(&recording["events"]) {
                let Some(at) = crate::value::integer(&event["at"]) else { return refused(target,"event times must be whole safe milliseconds"); };
                inputs = inputs.recorded_event(s(&event["event"]), at, event["payload"].clone());
            }
        }
        inputs.events.sort_by_key(|(_,at,_)| *at);
        for (id,reply) in &test.responses {
            if let Some(at) = reply.at {
                if inputs.at.is_none_or(|start| at < start) {
                    return refused(id,"a stub completion needs a recording and cannot be before its start");
                }
                inputs = inputs.effect_completed(id,at,reply.outputs.clone());
            }
        }
        inputs.completions.sort_by_key(|(_,at,_)| *at);
        for (port,value) in crate::entries(&declaration["inputs"]) {
            let Some(p) = image.ports(target).iter().find(|p| p.input && p.name == *port) else { return refused(target,format!("unknown interface input {port}")); };
            inputs.ports.insert((target.into(),port.clone()),input(&p.value_type,value));
        }
        let triggers = crate::list(&declaration["triggers"]);
        if script == triggers.is_empty() { return refused(target,"scripts need triggers; programs cannot declare them"); }
        let mut isolated = Session::new(image,&self.locale);
        isolated.test = Some(Box::new(test));
        let mut runs = vec![];
        let mut completed = vec![];
        let (mut effects, mut emits) = (vec![], vec![]);
        let count = if script { triggers.len() } else { 1 };
        let mut previous = inputs.at;
        for index in 0..count {
            let first_outcome = isolated.test.as_ref().unwrap().outcomes.len();
            let evaluated = if script {
                let trigger = s(&triggers[index]["capsule"]);
                let mut supplied = inputs.clone();
                // A trigger's own time starts its run after the recording's start, so it can wake a timer an earlier
                // trigger's run started.
                if let Some(at) = triggers[index].get("at").filter(|at| !at.is_null()) {
                    match (crate::value::integer(at), inputs.at) {
                        (Some(at), Some(start)) if at >= start => supplied = supplied.at(at),
                        _ => return refused(trigger,"a trigger's time needs a recording and cannot be before its start"),
                    }
                }
                // The triggers run in order in one session, so none starts before the one before it.
                if supplied.at < previous { return refused(trigger,"a trigger's run cannot start before the trigger before it"); }
                previous = supplied.at;
                if let Some(c) = image.capsules.get(trigger) {
                    let ports: Vec<_> = c.ports.iter().filter(|p| !p.input).collect();
                    let Some(payload) = triggers[index]["payload"].as_object() else { return refused(trigger,"trigger payload is not an object"); };
                    if ports.len() != payload.len() { return refused(trigger,"trigger payload fields do not match its declared ports"); }
                    for p in ports {
                        let Some(value) = payload.get(&p.name) else { return refused(trigger,format!("trigger payload has no {}",p.name)); };
                        supplied.ports.insert((trigger.into(),p.name.clone()),input(&p.value_type,value));
                    }
                }
                isolated.run(target,trigger,&supplied).map(|run| {
                    let (requests,events) = dispatched(&run.effects,&run.emits);
                    effects.extend(requests);
                    emits.extend(events);
                    runs.push(json!({"trigger":trigger,"steps":run.steps,"outputs":outputs(&run.outputs)}));
                    (run.outputs,None,run.failure)
                })
            } else {
                isolated.evaluate(target,&inputs).map(|run| {
                    emits.extend(dispatched(&[],&run.emits).1);
                    runs.push(json!({"trigger":null,"steps":[],"outputs":outputs(&run.outputs)}));
                    (run.outputs,run.verdict,run.failure)
                })
            };
            let test = isolated.test.as_mut().unwrap();
            match evaluated {
                Ok(evaluated) => completed.push(evaluated),
                Err(e) => { test.refusal.get_or_insert(json!({"step":target,"reason":e.message})); },
            }
            if let Some(run) = runs.last_mut() {
                run["exits"] = json!(test.outcomes[first_outcome..].iter().map(|(step,exit,code)| json!({"capsule":step,"exit":exit,"error_code":code})).collect::<Vec<_>>());
            }
            if test.refusal.is_some() { break; }
        }
        let mut test = isolated.test.unwrap();
        if test.refusal.is_none() {
            // Check every run's values and every invocation of a named step. Missing steps are checked only
            // after all triggers: a declaration can expect a step that a later trigger reaches.
            for (outputs,verdict,failure) in &completed {
                test.compare(target,&declaration["expect"],outputs,verdict.as_ref(),failure.as_ref(),image);
            }
            test.compare_exits(&declaration["expect"]);
            test.compare_writes(&declaration["expect"],image);
        }
        let status = if !test.mismatches.is_empty() { "fail" } else if test.refusal.is_some() { "refused" } else { "pass" };
        json!({"status":status,"refusal":test.refusal,"mismatches":test.mismatches,"runs":runs,"stubbed":test.stubbed,"effects":effects,"emits":emits})
    }

    pub(crate) fn test_refuse(&mut self, id: &str, reason: &str) {
        if let Some(test) = &mut self.test { test.refusal.get_or_insert(json!({"step":id,"reason":reason})); }
    }
    pub(crate) fn test_write(&mut self, variable: &str, value: &Value) {
        if let Some(test) = &mut self.test { test.writes.push((variable.into(),Runtime::Known(value.clone()))); }
    }
    pub(crate) fn test_outcome(&mut self, id: &str, exit: Option<&str>, code: Option<&str>) {
        if let Some(test) = &mut self.test { test.outcome(id,exit,code); }
    }
    pub(crate) fn test_producer_outcome(&mut self, id: &str, code: Option<&str>) {
        if self.test.is_none() { return; }
        let exit = (code.is_none() && self.image.capsules[id].op["name"] == "use").then_some("next");
        self.test_outcome(id,exit,code);
    }
    pub(crate) fn test_response(&mut self, id: &str) -> Result<Reply,(String,String)> {
        let test = self.test.as_mut().expect("only an isolated run reads stubs");
        let Some(reply) = test.responses.get(id).cloned() else {
            test.mismatch("missing_stub",id,json!("stub response"),Json::Null);
            return Err((crate::value::REFUSED.into(),format!("missing effect stub for {id}")));
        };
        test.stubbed.push(id.into());
        Ok(reply)
    }
}

#[cfg(test)]
mod dispatch_tests {
    use super::*;

    /// A report's effects and emits are measured from the runs (review finding task-1295-finding-1), not written as
    /// empty lists: the same script's requests are listed when it runs for a host, and none escape its stubs in a test.
    #[test]
    fn reports_list_what_runs_hand_their_host() {
        let bytes = capsule_compiler::emit(&capsule_compiler::Options::default()).unwrap();
        let image = crate::Image::load(&bytes).unwrap();
        let (script, trigger, tell) = ("alerts.on_alert", "alerts.on_alert.start", "alerts.on_alert.tell");
        let inputs = Inputs::new().at(1_793_059_200_000).json(trigger, "who", json!(["ann", "bob"]))
            .json(tell, "message", json!("notice.alert")).json("alerts.count", "value", json!("10"));
        let run = Session::new(&image, "en-GB").run(script, trigger, &inputs).unwrap();
        assert_eq!(run.failure, None);
        let (effects, _) = dispatched(&run.effects, &run.emits);
        assert_eq!(effects.iter().map(|e| (e["step"].clone(), e["action"].clone(), e["ports"]["to"].clone())).collect::<Vec<_>>(),
            ["ann", "bob"].map(|who| (json!(tell), json!("notify"), json!(who))));
        let emit = crate::Emit { capsule: "qa.raise".into(), event: "lifetimes.finished".into(),
            payload: Outs::from([("value".into(), Runtime::Known(Value::Bool(true)))]) };
        assert_eq!(dispatched(&[], &[emit]).1, [json!({"capsule":"qa.raise","event":"lifetimes.finished","payload":{"value":true}})]);

        // A corpus test that reaches a notify effect answers it from its stub, so nothing reaches the report's lists.
        let report = Session::new(&image, "en-GB").run_test("scriptchecks.case_9");
        assert_eq!(report["status"], "pass", "{report}");
        assert_eq!(report["stubbed"], json!(["typeops.callee.notice"]), "{report}");
        assert_eq!(report["effects"], json!([]), "{report}");
        assert_eq!(report["emits"], json!([]), "{report}");
    }
}
