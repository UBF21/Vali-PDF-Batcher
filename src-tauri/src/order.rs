use crate::models::DocInfo;
use serde::{Deserialize, Serialize};
use std::cmp::Ordering;
use std::iter::Peekable;
use std::str::Chars;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum OrderKey {
    Natural,
    Name,
    Modified,
    Created,
    Size,
    Pages,
    /// El orden que la persona dio a mano: no se reordena.
    Manual,
}

fn take_digits(it: &mut Peekable<Chars>) -> String {
    let mut s = String::new();
    while let Some(c) = it.peek().copied().filter(char::is_ascii_digit) {
        s.push(c);
        it.next();
    }
    s
}

/// Orden «natural»: los bloques de dígitos se comparan como números y las letras sin distinguir mayúsculas.
pub fn natural_cmp(a: &str, b: &str) -> Ordering {
    let (mut ai, mut bi) = (a.chars().peekable(), b.chars().peekable());
    loop {
        match (ai.peek().copied(), bi.peek().copied()) {
            (None, None) => return Ordering::Equal,
            (None, _) => return Ordering::Less,
            (_, None) => return Ordering::Greater,
            (Some(x), Some(y)) if x.is_ascii_digit() && y.is_ascii_digit() => {
                let (na, nb) = (take_digits(&mut ai), take_digits(&mut bi));
                let (ta, tb) = (na.trim_start_matches('0'), nb.trim_start_matches('0'));
                let o = ta.len().cmp(&tb.len()).then_with(|| ta.cmp(tb));
                if o != Ordering::Equal {
                    return o;
                }
            }
            (Some(x), Some(y)) => {
                let (lx, ly) = (x.to_lowercase().next().unwrap_or(x), y.to_lowercase().next().unwrap_or(y));
                if lx != ly {
                    return lx.cmp(&ly);
                }
                ai.next();
                bi.next();
            }
        }
    }
}

pub fn sort_docs(docs: &mut [DocInfo], key: OrderKey, descending: bool) {
    docs.sort_by(|a, b| {
        let o = match key {
            OrderKey::Natural => natural_cmp(&a.name, &b.name),
            OrderKey::Name => a.name.to_lowercase().cmp(&b.name.to_lowercase()),
            OrderKey::Modified => a.modified.cmp(&b.modified),
            OrderKey::Created => a.created.cmp(&b.created),
            OrderKey::Size => a.size.cmp(&b.size),
            OrderKey::Pages => a.effective_pages().unwrap_or(0).cmp(&b.effective_pages().unwrap_or(0)),
            OrderKey::Manual => Ordering::Equal,
        };
        if descending { o.reverse() } else { o }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::DocStatus;

    fn d(name: &str, size: u64, pages: u32, modified: i64) -> DocInfo {
        DocInfo {
            path: name.into(),
            name: name.into(),
            size,
            pages: Some(pages),
            status: DocStatus::Ok,
            modified,
            created: 0,
            read_only: false,
            piece: None,
            omit_pages: Vec::new(),
            features: Default::default(),
        }
    }

    fn names(v: &[DocInfo]) -> Vec<&str> {
        v.iter().map(|d| d.name.as_str()).collect()
    }

    #[test]
    fn natural_puts_2_before_10() {
        assert_eq!(natural_cmp("doc2.pdf", "doc10.pdf"), Ordering::Less);
        assert_eq!(natural_cmp("doc10.pdf", "doc2.pdf"), Ordering::Greater);
    }

    #[test]
    fn natural_ignores_case_and_leading_zeros() {
        assert_eq!(natural_cmp("A1.pdf", "a1.pdf"), Ordering::Equal);
        assert_eq!(natural_cmp("f007.pdf", "f12.pdf"), Ordering::Less);
    }

    #[test]
    fn sorts_by_creation_date_independently_of_modification() {
        let mk = |name: &str, created: i64, modified: i64| DocInfo { created, ..d(name, 1, 1, modified) };
        let mut v = vec![mk("a.pdf", 30, 1), mk("b.pdf", 10, 3), mk("c.pdf", 20, 2)];
        sort_docs(&mut v, OrderKey::Created, false);
        assert_eq!(names(&v), vec!["b.pdf", "c.pdf", "a.pdf"]);
        sort_docs(&mut v, OrderKey::Created, true);
        assert_eq!(names(&v), vec!["a.pdf", "c.pdf", "b.pdf"]);
    }

    #[test]
    fn manual_keeps_the_given_order_even_if_descending() {
        let base = vec![d("b10.pdf", 5, 9, 30), d("b2.pdf", 9, 1, 10), d("a.pdf", 1, 5, 20)];
        for descending in [false, true] {
            let mut v = base.clone();
            sort_docs(&mut v, OrderKey::Manual, descending);
            assert_eq!(names(&v), vec!["b10.pdf", "b2.pdf", "a.pdf"], "descending={descending}");
        }
    }

    #[test]
    fn manual_is_read_from_the_camel_case_key_the_interface_sends() {
        assert_eq!(serde_json::from_str::<OrderKey>("\"manual\"").unwrap(), OrderKey::Manual);
    }

    #[test]
    fn sorts_by_each_key() {
        let mut v = vec![d("b10.pdf", 5, 9, 30), d("b2.pdf", 9, 1, 10), d("a.pdf", 1, 5, 20)];
        sort_docs(&mut v, OrderKey::Natural, false);
        assert_eq!(names(&v), vec!["a.pdf", "b2.pdf", "b10.pdf"]);
        sort_docs(&mut v, OrderKey::Size, false);
        assert_eq!(names(&v), vec!["a.pdf", "b10.pdf", "b2.pdf"]);
        sort_docs(&mut v, OrderKey::Pages, true);
        assert_eq!(names(&v), vec!["b10.pdf", "a.pdf", "b2.pdf"]);
        sort_docs(&mut v, OrderKey::Modified, false);
        assert_eq!(names(&v), vec!["b2.pdf", "a.pdf", "b10.pdf"]);
    }

    #[test]
    fn sort_is_stable_for_equal_keys() {
        let mut v = vec![d("x.pdf", 1, 3, 0), d("y.pdf", 1, 3, 0), d("z.pdf", 1, 3, 0)];
        sort_docs(&mut v, OrderKey::Pages, false);
        assert_eq!(names(&v), vec!["x.pdf", "y.pdf", "z.pdf"]);
    }
}
