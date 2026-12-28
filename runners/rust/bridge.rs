pub use serde_json::{json, Value};

pub fn run<T: Into<Value>>(compute: impl FnOnce(Value) -> T) {
    let inputs = serde_json::from_reader(std::io::stdin().lock()).expect("Entrées JSON invalides");
    let result: Value = compute(inputs).into();
    // Seule la dernière ligne est le résultat. Les affichages restent distincts.
    println!("\n{result}");
}
