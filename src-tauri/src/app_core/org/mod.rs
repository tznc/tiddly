//! Org-mode files (`.org`) as tiddlers. This module holds the task primitives — TODO
//! keyword sequences and Org timestamps — with the same semantics as `org-core.ts`.

mod timestamp;
pub(crate) use timestamp::Timestamp;

/// TODO keywords: the not-done states, then the done states.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct TodoSequence {
    pub(crate) active: Vec<String>,
    pub(crate) done: Vec<String>,
}

impl Default for TodoSequence {
    /// Emacs' default `org-todo-keywords`: `TODO | DONE`.
    fn default() -> Self {
        Self { active: vec!["TODO".into()], done: vec!["DONE".into()] }
    }
}

impl TodoSequence {
    /// Parses a `#+TODO:` value such as `TODO(t) WAIT(w@/!) | DONE(d!)`, like
    /// `parseTodoSequence` in `org-core.ts`.
    pub(crate) fn parse(spec: &str) -> Self {
        let clean = |part: &str| -> Vec<String> {
            part.split_whitespace()
                .map(|word| word.find('(').filter(|_| word.ends_with(')')).map_or(word, |at| &word[..at]))
                .filter(|word| !word.is_empty())
                .map(String::from)
                .collect()
        };
        match spec.split_once('|') {
            Some((left, right)) => Self { active: clean(left), done: clean(right) },
            None => {
                let mut active = clean(spec);
                match active.pop() {
                    Some(last) => Self { active, done: vec![last] },
                    None => Self::default(),
                }
            }
        }
    }

    pub(crate) fn contains(&self, keyword: &str) -> bool {
        self.active.iter().chain(&self.done).any(|known| known == keyword)
    }

    pub(crate) fn is_done(&self, keyword: &str) -> bool {
        self.done.iter().any(|known| known == keyword)
    }
}

#[cfg(test)]
mod tests;
