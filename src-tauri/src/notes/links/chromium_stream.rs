//! Deserialize bookmark nodes directly from a reader, retaining only the bounded
//! preview records rather than a second, complete serde_json::Value tree.
use super::parse::{self, Parsed, MAX_BOOKMARKS};
use serde::de::{self, DeserializeSeed, IgnoredAny, MapAccess, SeqAccess, Visitor};
use std::fmt;

fn merge<E: de::Error>(target: &mut Parsed, incoming: Parsed) -> Result<(), E> {
    if target.bookmarks.len() + incoming.bookmarks.len() > MAX_BOOKMARKS {
        return Err(E::custom(
            "A bookmark import is limited to 25,000 links. Split the export and try again.",
        ));
    }
    target.bookmarks.extend(incoming.bookmarks);
    target.skipped += incoming.skipped;
    target.folders += incoming.folders;
    Ok(())
}
pub(super) struct Document;
impl<'de> DeserializeSeed<'de> for Document {
    type Value = Parsed;
    fn deserialize<D: de::Deserializer<'de>>(self, deserializer: D) -> Result<Parsed, D::Error> {
        deserializer.deserialize_map(self)
    }
}
impl<'de> Visitor<'de> for Document {
    type Value = Parsed;
    fn expecting(&self, formatter: &mut fmt::Formatter) -> fmt::Result {
        formatter.write_str("Chromium bookmark document")
    }
    fn visit_map<M: MapAccess<'de>>(self, mut map: M) -> Result<Parsed, M::Error> {
        let mut roots = None;
        while let Some(key) = map.next_key::<String>()? {
            if key == "roots" {
                roots = Some(map.next_value_seed(Roots)?);
            } else {
                map.next_value::<IgnoredAny>()?;
            }
        }
        roots.ok_or_else(|| de::Error::custom("This file has no Chromium bookmark roots"))
    }
}
struct Roots;
impl<'de> DeserializeSeed<'de> for Roots {
    type Value = Parsed;
    fn deserialize<D: de::Deserializer<'de>>(self, deserializer: D) -> Result<Parsed, D::Error> {
        deserializer.deserialize_map(self)
    }
}
impl<'de> Visitor<'de> for Roots {
    type Value = Parsed;
    fn expecting(&self, formatter: &mut fmt::Formatter) -> fmt::Result {
        formatter.write_str("Chromium bookmark roots")
    }
    fn visit_map<M: MapAccess<'de>>(self, mut map: M) -> Result<Parsed, M::Error> {
        let mut roots: [Option<Parsed>; 3] = [None, None, None];
        while let Some(key) = map.next_key::<String>()? {
            if let Some(index) = ["bookmark_bar", "other", "synced"]
                .iter()
                .position(|name| *name == key)
            {
                roots[index] = Some(map.next_value_seed(Node { depth: 0 })?);
            } else {
                map.next_value::<IgnoredAny>()?;
            }
        }
        let mut result = Parsed::default();
        for root in roots.into_iter().flatten() {
            merge(&mut result, root)?;
        }
        Ok(result)
    }
}
struct Node {
    depth: usize,
}
impl<'de> DeserializeSeed<'de> for Node {
    type Value = Parsed;
    fn deserialize<D: de::Deserializer<'de>>(self, deserializer: D) -> Result<Parsed, D::Error> {
        if self.depth > 64 {
            return Err(de::Error::custom("Bookmark folders are nested too deeply"));
        }
        deserializer.deserialize_map(self)
    }
}
impl<'de> Visitor<'de> for Node {
    type Value = Parsed;
    fn expecting(&self, formatter: &mut fmt::Formatter) -> fmt::Result {
        formatter.write_str("Chromium bookmark node")
    }
    fn visit_map<M: MapAccess<'de>>(self, mut map: M) -> Result<Parsed, M::Error> {
        let (mut kind, mut name, mut url, mut date): (
            Option<String>,
            Option<String>,
            Option<String>,
            Option<String>,
        ) = (None, None, None, None);
        let mut children = Parsed::default();
        while let Some(key) = map.next_key::<String>()? {
            match key.as_str() {
                "type" => kind = map.next_value()?,
                "name" => name = map.next_value()?,
                "url" => url = map.next_value()?,
                "date_added" => date = map.next_value()?,
                "children" => {
                    children = map.next_value_seed(Children {
                        depth: self.depth + 1,
                    })?
                }
                _ => {
                    map.next_value::<IgnoredAny>()?;
                }
            }
        }
        match kind.as_deref() {
            Some("url") => {
                let mut result = Parsed::default();
                parse::append(
                    &mut result,
                    name.as_deref().unwrap_or(""),
                    url.as_deref().unwrap_or(""),
                    &[],
                    date.as_deref().and_then(parse::chromium_date),
                )
                .map_err(de::Error::custom)?;
                Ok(result)
            }
            Some("folder") | None => {
                if let Some(name) = name {
                    children.folders += 1;
                    let prefix = parse::labels(&[name]);
                    if !prefix.is_empty() {
                        for bookmark in &mut children.bookmarks {
                            let mut labels = prefix.clone();
                            labels.append(&mut bookmark.labels);
                            bookmark.labels = parse::labels(&labels);
                        }
                    }
                }
                Ok(children)
            }
            _ => Ok(Parsed::default()),
        }
    }
}
struct Children {
    depth: usize,
}
impl<'de> DeserializeSeed<'de> for Children {
    type Value = Parsed;
    fn deserialize<D: de::Deserializer<'de>>(self, deserializer: D) -> Result<Parsed, D::Error> {
        deserializer.deserialize_seq(self)
    }
}
impl<'de> Visitor<'de> for Children {
    type Value = Parsed;
    fn expecting(&self, formatter: &mut fmt::Formatter) -> fmt::Result {
        formatter.write_str("Chromium bookmark children")
    }
    fn visit_seq<S: SeqAccess<'de>>(self, mut seq: S) -> Result<Parsed, S::Error> {
        let mut result = Parsed::default();
        while let Some(node) = seq.next_element_seed(Node { depth: self.depth })? {
            merge(&mut result, node)?;
        }
        Ok(result)
    }
}
