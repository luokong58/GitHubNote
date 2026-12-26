//! Windows Credential Manager through keyring-core and windows-native-keyring-store.
//!
//! Secrets never touch SQLite, the filesystem, logs or a command response. The
//! frontend only ever learns whether a key exists and a masked hint of its shape.

use keyring_core::{CredentialStore, Entry, Error};
use std::sync::{Arc, LazyLock};

static STORE: LazyLock<Option<Arc<CredentialStore>>> = LazyLock::new(|| {
    windows_native_keyring_store::Store::new()
        .ok()
        .map(|store| store as Arc<CredentialStore>)
});

/// Distinct from the Windows generic-credential default so GitHubNote's entries are easy to audit.
const SERVICE: &str = "com.githubnote.app.byok";
const MAX_SECRET_BYTES: usize = 4096;

fn entry(account: &str) -> Result<Entry, String> {
    let valid = !account.is_empty()
        && account.len() <= 100
        && account
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
    if !valid {
        return Err("Invalid credential account.".into());
    }
    let store = STORE
        .as_ref()
        .ok_or("Windows Credential Manager is unavailable.")?;
    Entry::new_in_store(store, SERVICE, account)
        .map_err(|_| "Secure credential storage is unavailable.".into())
}

pub fn set_secret(account: &str, secret: &str) -> Result<(), String> {
    if secret.is_empty() || secret.len() > MAX_SECRET_BYTES {
        return Err("Credential is empty or unexpectedly large.".into());
    }
    entry(account)?
        .set_password(secret)
        .map_err(|_| "Could not save the API key to Windows Credential Manager.".into())
}

pub fn get_secret(account: &str) -> Result<Option<String>, String> {
    match entry(account)?.get_password() {
        Ok(secret) => Ok(Some(secret)),
        Err(Error::NoEntry) => Ok(None),
        Err(_) => Err("Could not read the secure credential.".into()),
    }
}

pub fn delete_secret(account: &str) -> Result<(), String> {
    match entry(account)?.delete_credential() {
        Ok(()) | Err(Error::NoEntry) => Ok(()),
        Err(_) => Err("Could not delete the secure credential.".into()),
    }
}

/// `sk-abc…wxyz` style hint. Short secrets are fully masked so no character is revealed.
pub fn mask(secret: &str) -> String {
    const VISIBLE: usize = 4;
    const MINIMUM: usize = 12;
    let chars: Vec<char> = secret.chars().collect();
    if chars.len() < MINIMUM {
        return "•".repeat(8);
    }
    let prefix: String = chars.iter().take(VISIBLE).collect();
    let suffix: String = chars[chars.len() - VISIBLE..].iter().collect();
    format!("{prefix}••••••••{suffix}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mask_reveals_only_the_shape_of_a_long_secret() {
        assert_eq!(mask("sk-secret-123456"), "sk-s••••••••3456");
        assert!(!mask("sk-secret-123456").contains("secret"));
    }

    #[test]
    fn short_secrets_are_fully_masked() {
        assert_eq!(mask("abc"), "••••••••");
        assert_eq!(mask(""), "••••••••");
    }

    #[test]
    fn account_names_are_validated() {
        assert!(entry("openai").is_ok());
        assert!(entry("").is_err());
        assert!(entry("../evil").is_err());
        assert!(entry("with space").is_err());
    }
}
