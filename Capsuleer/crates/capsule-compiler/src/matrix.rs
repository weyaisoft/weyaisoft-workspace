// trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038
// trace: REQ-0050 REQ-0025 REQ-0026 ARC-0009 ARC-0023 IMP-0008 IMP-0028
// trace: BRN-0039 REQ-0024 ARC-0014 IMP-0010
//! The capability matrix (capsuleer-schemas/matrix): what each type can do, contain and drive, generated from the
//! checked world. Ports come from the types phase, and every capability probe (can this
//! type emit that event, can that script type hear it) is a trial world checked by this compiler's own phases.
use super::{check, confidentiality::event_of, emit::accepts, logic, policy, types, CheckCache, World};
use crate::{
    canonical::{json as canonical, text_order},
    list, s,
    schema::Schemas,
    Diagnostic, Matrix, Phase,
};
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet};

/// The matrix's files, in the order they're written and checked.
pub(crate) const FILES: [&str; 4] = ["types.json", "contains.json", "drives.json", "report.json"];

/// A table's values in id order (matrix.mjs sorts by id or name with `<`, which text_order matches).
fn sorted<'a>(w: &'a World, kind: &str) -> Vec<(&'a str, &'a Value)> {
    let mut rows: Vec<_> = w.table(kind).iter().map(|(id, e)| (id.as_str(), &e.value)).collect();
    rows.sort_by(|a, b| text_order(a.0, b.0));
    rows
}
/// The effects as drives.json lists them: as declared, each with the name of the file declaring it (its label, which
/// the retired validate.mjs stored on every effect it read).
fn labelled_effects(w: &World) -> Vec<Value> {
    let mut rows: Vec<_> = w.table("effect").iter().collect();
    rows.sort_by(|a, b| text_order(a.0, b.0));
    rows.into_iter()
        .map(|(_, e)| {
            let file = e.path.rsplit_once(".effects[").map_or(e.path.as_str(), |(file, _)| file);
            let mut effect = e.value.clone();
            effect["label"] = json!(std::path::Path::new(file).file_name().map(|n| n.to_string_lossy()));
            effect
        })
        .collect()
}
fn host_accepts(host: &Value, ty: &str) -> bool {
    ty != "app" && (ty == "group" || list(&host["accepts"]).iter().any(|a| a == "*" || a == ty))
}

/// The checked baseline and what a probe needs to check a trial world against it.
struct Probes<'a> {
    w: &'a World,
    documents: &'a [(String, Value)],
    schemas: &'a Schemas,
    cache: &'a mut CheckCache,
}
impl Probes<'_> {
    /// A temporary capsule of a type, as matrix.mjs's probeCapsule writes it.
    fn capsule(&self, ty: &str, id: &str, op: Value, home: Option<Value>) -> Value {
        let version = self.w.get("type", ty).map_or(Value::Null, |t| t["version"].clone());
        let mut c = json!({"schema":"capsuleer/capsule@1","id":id,"type":{"id":ty,"version":version},"revision":1,
            "owner":{"kind":"system","id":"capsuleer"},"origin":{"made_by":{"kind":"system","id":"capsuleer"},"created_ms":1793059200000u64},
            "text":{"title_key":"capsule.menus.default.title","intent":"Checks a declared schema capability before presenting it.",
                "description":"A temporary capsule checked by the same validator as ordinary documents."},
            "logic":{"op":op}});
        if let Some(home) = home {
            c["home"] = home;
        }
        c
    }
    /// Whether the baseline with these capsules added passes their shape and every semantic phase.
    fn accepted(&mut self, capsules: Vec<Value>) -> bool {
        let mut documents = self.documents.to_vec();
        for c in capsules {
            let path = format!("matrix probe {}", s(&c["id"]));
            if !self.schemas.structure(&c, &path).is_empty() {
                return false;
            }
            documents.push((path, c));
        }
        check(&documents.iter().collect::<Vec<_>>(), self.documents.len(), true, true, self.w.revision, self.schemas, self.cache).is_empty()
    }
    /// A capsule of the type can raise the event through an emit op.
    fn emits(&mut self, ty: &str, event: &Value) -> bool {
        let approval = match &event["needs_approval"] {
            Value::Null => json!(false),
            v => v.clone(),
        };
        let mut c = self.capsule(ty, "matrix_probe.emitter", json!({"name":"emit","event":event["id"],"needs_approval":approval}), None);
        let ports = std::iter::once("when").chain(list(&event["payload"]).iter().map(|p| s(&p["name"])));
        c["bindings"] = ports.map(|port| json!({"port":port,"source":{"kind":"context","ref":"matrix.payload"}})).collect();
        self.accepted(vec![c])
    }
    /// A script of the type can hold a trigger listening for the event.
    fn receives(&mut self, ty: &Value, event: &Value) -> bool {
        let Some(host) = list(&ty["hosts"]).iter().find(|h| host_accepts(h, "step")) else {
            return false;
        };
        let mut script = self.capsule(s(&ty["id"]), "matrix_probe.script", json!({"name":"script","max_effects":0}), None);
        let home = json!({"capsule":"matrix_probe.script","host":host["name"]});
        // A trigger on an event that names its capsule listens to one that raises it (issue 584); with none in the world,
        // nothing can be heard.
        let mut op = json!({"name":"trigger","on":"event","ref":event["id"]});
        if logic::sourced(event) {
            let id = s(&event["id"]);
            let Some((source, _)) = self.w.table("capsule").iter().find(|(c, _)| logic::sends(self.w, c, id)) else { return false };
            op["from"] = json!([source]);
        }
        let trigger = self.capsule("step", "matrix_probe.trigger", op, Some(home.clone()));
        let end = self.capsule("step", "matrix_probe.end", json!({"name":"return"}), Some(home));
        script["flow"] = json!([{"from":"matrix_probe.trigger","exit":"next","to":"matrix_probe.end"}]);
        self.accepted(vec![script, trigger, end])
    }
}

/// An op's port seen at one value type, with the capsules that witness it.
type Ends = Vec<(String, Value)>;
fn witness(ends: &mut Ends, op: &str, port: &Value, capsule: &str) {
    let identity = format!("{op}.{}", s(&port["name"]));
    let at = match ends.iter().position(|(i, _)| *i == identity) {
        Some(at) => at,
        None => {
            ends.push((identity, json!({"op":op,"port":port["name"],"witnesses":[]})));
            ends.len() - 1
        }
    };
    ends[at].1["witnesses"].as_array_mut().unwrap().push(json!(capsule));
}

/// The matrix of the world the last complete check retained (the emitter's snapshot). `sources` are the files it was
/// read from, relative to the schemas root.
pub(crate) fn generate(cache: &mut CheckCache, schemas: &Schemas, sources: Vec<String>) -> Result<Matrix, Vec<Diagnostic>> {
    let Some((w, documents)) = cache.emit_world.take() else {
        let mut e = Diagnostic::new(Phase::Emit, "E_MATRIX_SNAPSHOT", "", "$", "no checked snapshot was retained");
        e.fix = "Run the complete checker before generating the matrix.".into();
        return Err(vec![e]);
    };
    let mut type_errors = vec![];
    let typed = types::typed(&w, schemas, &mut type_errors);
    let mut contract_errors: Vec<String> = type_errors.iter().map(|e| format!("{}: {}", e.path, e.message)).collect();
    let all_types = sorted(&w, "type");
    let events = sorted(&w, "event");
    let ops = sorted(&w, "op");
    let effects = sorted(&w, "effect");
    let settings = sorted(&w, "setting");
    let capsules = sorted(&w, "capsule");
    let script_types: Vec<_> = all_types.iter().filter(|(id, _)| w.op(&json!({"type":{"id":id}}))["name"] == "script").collect();

    let mut probes = Probes { w: &w, documents: &documents, schemas, cache };
    let mut producers = BTreeMap::new();
    let mut targets = BTreeMap::new();
    for (id, event) in &events {
        let raised = |by: &str| list(&event["raised_by"]).iter().any(|x| x == by);
        let mut ids = vec![];
        for (ty, t) in &all_types {
            if raised("renderer") && w.get("renderer", s(&t["renderer"])).is_some() || raised("logic") && probes.emits(ty, event) {
                ids.push(*ty);
            }
        }
        // The engine raises its own events (state.changed after a write commits), so they need no producing type.
        if ids.is_empty() && !raised("engine") {
            contract_errors.push(format!("event {id} has no type that can raise it"));
        }
        producers.insert(*id, ids);
        targets.insert(*id, script_types.iter().filter(|(_, t)| probes.receives(t, event)).map(|(ty, _)| *ty).collect::<Vec<_>>());
    }
    for (id, effect) in &effects {
        if s(&effect["purpose"]).trim().is_empty() {
            contract_errors.push(format!("action {id} has no help (purpose)"));
        }
    }

    let per_type: Vec<Value> = all_types
        .iter()
        .map(|(id, t)| {
            let open: Vec<_> = settings.iter().filter(|(sid, _)| policy(t, sid) != "off").collect();
            // The catalogue actions a capsule of this type accepts, by the rule its capability list follows (emit.rs).
            let on = settings.iter().filter(|(sid, _)| policy(t, sid) == "on").count();
            // Any drawn capsule takes a press once a script's button trigger names it, so a drawn type lists press.
            let (drawn, policy_on) = (!t["renderer"].is_null(), |setting: &str| policy(t, setting) == "on");
            let actions: Vec<_> = w.table("action").iter().filter(|(_, a)| accepts(&a.value, on, &policy_on, drawn, drawn))
                .map(|(id, _)| id.as_str()).collect();
            let mut forms: Vec<_> = list(&t["forms"]).iter().map(s).collect();
            forms.sort_by(|a, b| text_order(a, b));
            let mut groups: Vec<_> = open.iter().map(|(_, d)| s(&d["group"])).collect::<BTreeSet<_>>().into_iter().collect();
            groups.sort_by(|a, b| text_order(a, b));
            let switchable = open.iter().filter(|(sid, d)| d["value_type"]["kind"] == "bool" && policy(t, sid) == "on").map(|(sid, d)| {
                let default = t["defaults"].get(*sid).unwrap_or(&d["default"]);
                json!({"setting":sid,"default":default,"help_key":d["help_key"]})
            });
            let mut row = json!({"id":id,"renderer":t["renderer"],"forms":forms,"setting_groups":groups,
                "settings":open.iter().map(|(sid, _)| json!({"id":sid,"policy":policy(t, sid)})).collect::<Vec<_>>(),
                "events_raised":events.iter().filter(|(e, _)| producers[e].contains(id)).map(|(e, _)| *e).collect::<Vec<_>>(),
                "actions_accepted":actions,"switchable_abilities":switchable.collect::<Vec<_>>()});
            // A type with no renderer (ticket 2536, a named layout) has no renderer in its row, as matrix.mjs writes it.
            if t["renderer"].is_null() {
                row.as_object_mut().unwrap().remove("renderer");
            }
            row
        })
        .collect();
    let contains: Vec<Value> = all_types
        .iter()
        .map(|(id, t)| {
            let mut hosts: Vec<_> = list(&t["hosts"]).iter().collect();
            hosts.sort_by(|a, b| text_order(s(&a["name"]), s(&b["name"])));
            let hosts: Vec<_> = hosts
                .iter()
                .map(|h| json!({"name":h["name"],"accepts":all_types.iter().filter(|(c, _)| host_accepts(h, c)).map(|(c, _)| *c).collect::<Vec<_>>()}))
                .collect();
            json!({"type":id,"parts":list(&t["parts"]),"hosts":hosts})
        })
        .collect();

    // The types phase supplies complete, parameter-resolved ports, including component and event ports. Equal
    // descriptors form a Cartesian set of compatible outputs and inputs: a type relation, not permission to cross
    // component boundaries or overwrite an already supplied input.
    let mut groups: BTreeMap<String, (Value, Ends, Ends)> = BTreeMap::new();
    let mut witnessed = BTreeSet::new();
    let mut declarations = vec![];
    for (id, c) in &capsules {
        let o = w.op(c);
        if o.is_null() {
            continue;
        }
        let name = s(&o["name"]).to_string();
        declarations.push((*id, o, &c["machine"]));
        if w.get("op", &name).is_none() {
            continue;
        }
        witnessed.insert(name.clone());
        for port in typed.ports.get(*id).map_or(&[][..], Vec::as_slice) {
            let vt = types::normalise(&port["value_type"]);
            let group = groups.entry(canonical(&vt)).or_insert_with(|| (vt, vec![], vec![]));
            let ends = if port["direction"] == "out" { &mut group.1 } else { &mut group.2 };
            witness(ends, &name, port, id);
        }
    }
    let mut port_groups: Vec<_> = groups.into_iter().collect();
    port_groups.sort_by(|a, b| text_order(&a.0, &b.0));
    let ends = |e: Ends| e.into_iter().map(|(_, v)| v).collect::<Vec<_>>();
    let port_groups: Vec<Value> = port_groups.into_iter().map(|(_, (vt, outputs, inputs))| json!({"value_type":vt,"outputs":ends(outputs),"inputs":ends(inputs)})).collect();
    // A receiver is any op the checker gives an event's payload to, apart from emit, which raises it, and any state
    // machine with a transition on the event.
    let receives = |o: &Value, machine: &Value, event: &str| match s(&o["name"]) {
        "state_machine" => list(&machine["transitions"]).iter().any(|t| t["event"] == event),
        "emit" => false,
        name => event_of(name, o) == Some(event),
    };
    let event_drives: Vec<Value> = events
        .iter()
        .map(|(id, e)| {
            let receivers: Vec<_> = declarations.iter().filter(|(_, o, m)| receives(o, m, id)).map(|(c, ..)| *c).collect();
            json!({"id":id,"raised_by":e["raised_by"],"payload":e["payload"],"producer_types":producers[id],"script_types":targets[id],"receivers":receivers})
        })
        .collect();
    let mut discovery_gaps: Vec<Value> = event_drives
        .iter()
        .filter(|e| list(&e["receivers"]).is_empty())
        .map(|e| json!({"kind":"event_without_receiver","id":e["id"]}))
        .collect();
    for (id, _) in &effects {
        if !declarations.iter().any(|(_, o, _)| o["name"] == "effect" && o["action"] == *id) {
            discovery_gaps.push(json!({"kind":"action_without_trigger","id":id}));
        }
    }
    contract_errors.sort_by(|a, b| text_order(a, b));
    contract_errors.dedup();
    let actions_status = "Each type's actions_accepted are the catalogue actions its capsules' capability lists name: an action whose every argument takes a setting or a setting's value, which needs a setting the type's policy leaves on, or a capsule or a capsule's name; and whose needs hold: each setting it writes at policy on, a type with a renderer, and for press a capsule a script's button trigger names, which any drawn type's capsule can be.";
    let gaps = discovery_gaps.len();
    let report = json!({"contract_errors":contract_errors,"discovery_gaps":discovery_gaps,"sources":sources,"actions_status":actions_status,
        "port_scope":"Concrete signature instances from checked examples. Each group pairs every output with every input at its exact value type and unit. Retain witness parameters and component/flow rules; raw signatures describe other parameterisations.",
        "unwitnessed_ops":ops.iter().filter(|(name, _)| !witnessed.contains(*name)).map(|(name, _)| *name).collect::<Vec<_>>(),
        "renderer_events":"Producer types reflect the catalogue renderer role; gesture execution is not tested by this report."});
    let values = [
        json!({"types":per_type,"actions_status":actions_status}),
        json!({"types":contains}),
        json!({"events":event_drives,"ops":ops.iter().map(|(_, o)| o).collect::<Vec<_>>(),"effects":labelled_effects(&w),"port_groups":port_groups}),
        report,
    ];
    Ok(Matrix {
        files: FILES.into_iter().zip(values.iter().map(|v| format!("{}\n", canonical(v)))).collect(),
        contract_errors,
        discovery_gaps: gaps,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_matrix_without_a_checked_snapshot_is_refused() {
        let errors = generate(&mut CheckCache::default(), &Schemas::default(), vec![]).err().unwrap();
        assert_eq!(errors.iter().map(|e| e.code).collect::<Vec<_>>(), ["E_MATRIX_SNAPSHOT"]);
    }
}
