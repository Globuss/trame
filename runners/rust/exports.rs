// Analyse dans le conteneur de calcul, sans charger le module ni exécuter de code utilisateur.
use serde_json::{json, Value};
use std::io::{self, Read};
use syn::{Expr, FnArg, Item, ItemFn, Lit, Meta, Pat, ReturnType, Stmt, Type, Visibility};

fn scalar(ty: &Type) -> Option<&'static str> {
    let Type::Path(path) = ty else { return None };
    if path.qself.is_some() {
        return None;
    }
    ["i32", "u32", "f32", "f64", "bool"]
        .into_iter()
        .find(|ty| path.path.is_ident(ty))
}

fn parameter(ty: &Type) -> Option<&'static str> {
    if let Type::Reference(reference) = ty {
        if reference.lifetime.is_none() && reference.mutability.is_none() {
            if let Type::Slice(slice) = &*reference.elem {
                return (scalar(&slice.elem) == Some("f64")).then_some("&[f64]");
            }
        }
    }
    scalar(ty)
}

fn output(ty: &Type) -> Option<&'static str> {
    match ty {
        Type::Path(path) if path.qself.is_none() && path.path.is_ident("String") => Some("String"),
        Type::Reference(reference)
            if reference.mutability.is_none()
                && reference.lifetime.as_ref()?.ident == "static"
                && matches!(&*reference.elem, Type::Path(path) if path.qself.is_none() && path.path.is_ident("str")) =>
        {
            Some("str")
        }
        _ => scalar(ty),
    }
}

fn descriptor(item: &ItemFn) -> Option<Value> {
    let sig = &item.sig;
    if !matches!(item.vis, Visibility::Public(_))
        || sig.asyncness.is_some()
        || sig.unsafety.is_some()
        || sig.abi.is_some()
        || !sig.generics.params.is_empty()
        || sig.generics.where_clause.is_some()
        || sig.inputs.len() > 16
    {
        return None;
    }
    let name = sig.ident.to_string();
    if name.len() > 64
        || !name.as_bytes()[0].is_ascii_lowercase()
        || !name.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'_')
        || matches!(name.as_str(), "constructor" | "prototype" | "then")
    {
        return None;
    }
    let ReturnType::Type(_, ty) = &sig.output else {
        return None;
    };
    let returns = output(ty)?;
    let mut params = vec![];
    let mut arguments = vec![];
    for arg in &sig.inputs {
        let FnArg::Typed(input) = arg else {
            return None;
        };
        if !input.attrs.is_empty() {
            return None;
        }
        let ty = parameter(&input.ty)?;
        params.push(ty);
        let label = match &*input.pat {
            Pat::Ident(id) => id.ident.to_string(),
            Pat::Wild(_) => "_".into(),
            _ => return None,
        };
        arguments.push(format!("{label}: {ty}"));
    }
    let label = if returns == "str" {
        "&'static str"
    } else {
        returns
    };
    let signature = format!("{name}({}) -> {label}", arguments.join(", "));
    if signature.len() > 512 {
        return None;
    }
    let mut docs = String::new();
    for attr in &item.attrs {
        let path = attr.path();
        if path.is_ident("inline") || path.is_ident("allow") || path.is_ident("must_use") {
            continue;
        }
        // Un attribut conditionnel peut supprimer la fonction avant l'édition de liens.
        if !path.is_ident("doc") {
            return None;
        }
        if let Meta::NameValue(meta) = &attr.meta {
            if let Expr::Lit(expr) = &meta.value {
                if let Lit::Str(text) = &expr.lit {
                    if docs.len() < 1024 {
                        docs.push_str(text.value().trim());
                        docs.push('\n');
                    }
                }
            }
        }
    }
    let documentation = docs[..docs.floor_char_boundary(1024)].trim();
    Some(
        json!({ "name": name, "signature": signature, "params": params, "returns": returns, "documentation": documentation }),
    )
}

fn exports(source: &str) -> Vec<Value> {
    // Rustc reste responsable du diagnostic si la cellule est invalide.
    let Ok(block) = syn::parse_str::<syn::Block>(&format!("{{\n{source}\n}}")) else {
        return vec![];
    };
    let mut functions = vec![];
    let mut bytes = 2;
    for statement in block.stmts {
        let Stmt::Item(Item::Fn(item)) = statement else {
            continue;
        };
        if let Some(function) = descriptor(&item) {
            bytes += function.to_string().len() + 1;
            if bytes > 64 * 1024 {
                break;
            }
            functions.push(function);
            if functions.len() == 32 {
                break;
            }
        }
    }
    functions
}

fn main() -> io::Result<()> {
    let mut source = String::new();
    io::stdin().read_to_string(&mut source)?;
    println!("{}", Value::Array(exports(&source)));
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_cell_level_public_functions() {
        let source = r#"
          // pub fn comment() -> f64 { 1. }
          let s = "pub fn text() -> bool { true }";
          fn private() -> u32 { 0 }
          mod nested { pub fn internal() -> bool { false } }
          /// Calcule une moyenne.
          pub fn mean(
              data: &[f64],
              mut count: u32,
          ) -> f64 { data.iter().sum::<f64>() / count as f64 }
          mean(&[1.,2.], 2)
        "#;
        assert_eq!(
            exports(source),
            vec![
                json!({"name":"mean","params":["&[f64]", "u32"], "returns":"f64","documentation":"Calcule une moyenne.", "signature":"mean(data: &[f64], count: u32) -> f64"})
            ]
        );
    }

    #[test]
    fn text_results_keep_their_ownership() {
        let functions = exports(
            r#"
            pub fn main() -> &'static str { "Hello World!" }
            pub fn price(n: i32) -> String { format!("{n} €") }
            pub fn nope(text: String) -> String { text }
            pub fn borrow(s: &'static str) -> &'static str { s }
            pub fn mutable() -> &'static mut str { todo!() }
        "#,
        );
        assert_eq!(functions.len(), 2);
        assert_eq!(functions[0]["signature"], "main() -> &'static str");
        assert_eq!(functions[0]["returns"], "str");
        assert_eq!(functions[1]["signature"], "price(n: i32) -> String");
        assert_eq!(functions[1]["returns"], "String");
    }

    #[test]
    fn skips_incompatible_signatures() {
        assert!(exports(
            r#"
             pub async fn wait() -> i32 {0}
             pub fn hidden<T>() -> i32 {0}
             pub fn nope(a: &'static [f64]) -> f64 {0.}
             pub fn then() -> f64 {0.}
             pub fn with_ref(x: &mut [f64]) -> f64 {0.}
             pub fn unsafe_integer() -> u64 {0}
             #[cfg(test)] pub fn conditional() -> i32 {42}
             pub fn println_only() {}
        "#
        )
        .is_empty());
    }
}
