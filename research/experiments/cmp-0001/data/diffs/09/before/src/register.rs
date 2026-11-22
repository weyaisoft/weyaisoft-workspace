use std::collections::BTreeMap;
use std::fmt;

#[derive(Clone, Copy, Debug, Eq, Ord, PartialEq, PartialOrd)]
pub enum Action {
    Inspect,
    Amend,
    Release,
}

impl fmt::Display for Action {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let name = match self {
            Self::Inspect => "inspect",
            Self::Amend => "amend",
            Self::Release => "release",
        };
        f.write_str(name)
    }
}

#[derive(Clone, Copy, Debug, Eq, Ord, PartialEq, PartialOrd)]
pub enum Outcome {
    Allowed,
    Refused,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Decision {
    pub at: u64,
    pub actor_id: String,
    pub record_id: String,
    pub action: Action,
    pub outcome: Outcome,
}

#[derive(Clone, Debug, Eq, Ord, PartialEq, PartialOrd)]
pub struct Series {
    pub record_id: String,
    pub action: Action,
    pub outcome: Outcome,
}

impl Decision {
    pub fn series(&self) -> Series {
        Series {
            record_id: self.record_id.clone(),
            action: self.action,
            outcome: self.outcome,
        }
    }
}

#[derive(Default)]
pub struct Register {
    entries: Vec<Decision>,
}

impl Register {
    pub fn push(&mut self, entry: Decision) {
        self.entries.push(entry);
    }

    pub fn entries(&self) -> &[Decision] {
        &self.entries
    }

    pub fn counts(&self) -> BTreeMap<Series, usize> {
        let mut counts = BTreeMap::new();
        for entry in self.entries() {
            *counts.entry(entry.series()).or_default() += 1;
        }
        counts
    }

    pub fn for_actor<'a>(
        &'a self,
        actor_id: &'a str,
    ) -> impl Iterator<Item = &'a Decision> + 'a {
        self.entries.iter().filter(move |e| e.actor_id == actor_id)
    }
}
