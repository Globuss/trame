pub use serde_json::{json, Value};

pub fn run<T: Into<Value>>(compute: impl FnOnce(Value) -> T) {
    let inputs = serde_json::from_reader(std::io::stdin().lock()).expect("Entrées JSON invalides");
    let result: Value = compute(inputs).into();
    // Seule la dernière ligne est le résultat. Les affichages restent distincts.
    println!("\n{result}");
}

pub fn allocate_values(len: u32) -> *mut f64 {
    let values = vec![0.0; len as usize].into_boxed_slice();
    Box::into_raw(values) as *mut f64
}

// Les deux exports restent absents des cellules sans tableau. Le pointeur est
// une adresse en octets, la longueur compte les f64, y compris pour un lot vide.
#[macro_export]
macro_rules! export_buffers {
    () => {
        const _: () = {
            #[export_name = "trame_alloc"]
            pub extern "C" fn alloc(len: u32) -> *mut f64 {
                $crate::allocate_values(len)
            }

            #[export_name = "trame_free"]
            pub unsafe extern "C" fn free(ptr: *mut f64, len: u32) {
                // L'appelant restitue exactement le pointeur et la longueur de alloc.
                let slice = ::std::ptr::slice_from_raw_parts_mut(ptr, len as usize);
                drop(unsafe { ::std::boxed::Box::from_raw(slice) });
            }
        };
    };
}

// wasm32 transmet la longueur UTF-8 et l'adresse en un seul retour i64.
fn utf8(ptr: *const u8, len: usize) -> u64 {
    ((len as u64) << 32) | ptr as u64
}

pub fn static_text(text: &'static str) -> u64 {
    utf8(text.as_ptr(), text.len())
}

pub fn owned_text(text: String) -> u64 {
    let bytes = text.into_bytes().into_boxed_slice();
    let len = bytes.len();
    utf8(Box::into_raw(bytes) as *mut u8, len)
}

#[macro_export]
macro_rules! export_text_release {
    () => {
        const _: () = {
            #[export_name = "trame_free_str"]
            pub unsafe extern "C" fn free(ptr: *mut u8, len: u32) {
                // Seuls les résultats de owned_text sont restitués par l'appelant.
                let bytes = ::std::ptr::slice_from_raw_parts_mut(ptr, len as usize);
                drop(unsafe { ::std::boxed::Box::from_raw(bytes) });
            }
        };
    };
}
