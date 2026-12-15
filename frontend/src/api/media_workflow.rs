use crate::WORKFLOW_TOKENS;

const MAX_TOKEN_BYTES: usize = 8 * std::mem::size_of::<u32>();

#[no_mangle]
pub extern "C" fn is_workflow_token(
    field: usize,
    length: usize,
    word0: u32,
    word1: u32,
    word2: u32,
    word3: u32,
    word4: u32,
    word5: u32,
    word6: u32,
    word7: u32,
) -> bool {
    if length > MAX_TOKEN_BYTES {
        return false;
    }
    let words = [word0, word1, word2, word3, word4, word5, word6, word7].map(u32::to_le_bytes);
    let Some(input) = words.as_flattened().get(..length) else {
        return false;
    };
    let Some(choices) = WORKFLOW_TOKENS.get(field) else {
        return false;
    };
    choices.iter().any(|token| token.as_bytes() == input)
}

#[no_mangle]
pub extern "C" fn is_workflow_number(value: f64) -> bool {
    value.is_finite() && value >= 0.0 && value.trunc() == value
}
