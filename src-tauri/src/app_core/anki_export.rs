//! Writes Anki-importable CSV files (already built by the wiki iframe) to a chosen folder.

use std::{
    fs,
    path::{Path, PathBuf},
};

use serde::{Deserialize, Serialize};

use super::AppResult;

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct AnkiExportFile {
    pub(crate) file_name: String,
    pub(crate) csv_content: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct AnkiExportResponse {
    pub(crate) output_dir: String,
    pub(crate) files: Vec<String>,
}

/// Replaces path separators, dots, and other filesystem-hostile characters so a deck/profile
/// name can never escape `output_dir` (e.g. via `..`) or collide with a reserved file.
pub(crate) fn sanitize_export_filename(name: &str) -> String {
    let mut out = String::new();
    for ch in name.chars() {
        if ch.is_ascii_alphanumeric() || ch == '-' || ch == '_' || ch == ' ' {
            out.push(ch);
        } else {
            out.push('-');
        }
    }
    let trimmed = out.trim().to_string();
    if trimmed.chars().any(|ch| ch.is_ascii_alphanumeric()) {
        trimmed
    } else {
        "export".to_string()
    }
}

/// Strips a case-insensitive trailing `.csv` (ASCII, so byte-slicing stays on a char boundary)
/// before sanitizing, so a caller-supplied "Deck.csv" doesn't come out as "Deck-csv.csv".
fn strip_csv_suffix(raw_name: &str) -> &str {
    if raw_name.len() >= 4 && raw_name[raw_name.len() - 4..].eq_ignore_ascii_case(".csv") {
        &raw_name[..raw_name.len() - 4]
    } else {
        raw_name
    }
}

fn csv_filename(raw_name: &str) -> String {
    format!("{}.csv", sanitize_export_filename(strip_csv_suffix(raw_name)))
}

pub(crate) fn write_anki_export_files(output_dir: &Path, files: &[AnkiExportFile]) -> AppResult<AnkiExportResponse> {
    if files.is_empty() {
        return Err("No CSV files to export".to_string());
    }
    fs::create_dir_all(output_dir).map_err(|error| error.to_string())?;
    let mut written: Vec<String> = Vec::with_capacity(files.len());
    for file in files {
        let path: PathBuf = output_dir.join(csv_filename(&file.file_name));
        fs::write(&path, &file.csv_content).map_err(|error| error.to_string())?;
        written.push(path.display().to_string());
    }
    Ok(AnkiExportResponse {
        output_dir: output_dir.display().to_string(),
        files: written,
    })
}

#[cfg(test)]
mod tests {
    use tempfile::tempdir;

    use super::*;

    #[test]
    fn sanitize_export_filename_replaces_path_separators() {
        assert_eq!(sanitize_export_filename("../../etc/passwd"), "------etc-passwd");
        assert_eq!(sanitize_export_filename("Spanish vocab"), "Spanish vocab");
        assert_eq!(sanitize_export_filename("???"), "export");
    }

    #[test]
    fn csv_filename_avoids_double_extension_for_names_already_ending_in_csv() {
        assert_eq!(csv_filename("Spanish vocab.csv"), "Spanish vocab.csv");
        assert_eq!(csv_filename("Spanish vocab.CSV"), "Spanish vocab.csv");
        assert_eq!(csv_filename("Spanish vocab"), "Spanish vocab.csv");
    }

    #[test]
    fn write_anki_export_files_writes_each_csv_under_output_dir() {
        let temp = tempdir().unwrap();
        let output_dir = temp.path().join("nested").join("exports");
        let files = vec![
            AnkiExportFile { file_name: "Spanish vocab.csv".to_string(), csv_content: "a,b\n".to_string() },
            AnkiExportFile { file_name: "../escape".to_string(), csv_content: "c,d\n".to_string() },
        ];

        let response = write_anki_export_files(&output_dir, &files).unwrap();

        assert_eq!(response.files.len(), 2);
        assert_eq!(
            fs::read_to_string(output_dir.join("Spanish vocab.csv")).unwrap(),
            "a,b\n",
        );
        assert_eq!(fs::read_to_string(output_dir.join("---escape.csv")).unwrap(), "c,d\n");
        // Every written path must stay under output_dir -- sanitization must not let a
        // crafted file name (e.g. "../escape") write outside the chosen export folder.
        let entries: Vec<_> = fs::read_dir(&output_dir).unwrap().collect();
        assert_eq!(entries.len(), 2);
    }

    #[test]
    fn write_anki_export_files_rejects_empty_input() {
        let temp = tempdir().unwrap();
        let error = write_anki_export_files(temp.path(), &[]).expect_err("empty file list should error");
        assert!(error.contains("No CSV files"));
    }
}
