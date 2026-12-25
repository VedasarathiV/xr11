//! Built-in categories and file-type classification.

use crate::model::Category;
use std::path::{Path, PathBuf};

pub const OTHER: &str = "other";
pub const MODELS: &str = "models";

/// `(id, display name, icon, extensions)` of the built-in categories, in sidebar order.
const BUILTIN: &[(&str, &str, &str, &[&str])] = &[
    (
        "video",
        "Video",
        "cat-video",
        &[
            "3gp", "asf", "avi", "flv", "m2ts", "m4v", "mkv", "mov", "mp4", "mpe", "mpeg", "mpg",
            "ogv", "qt", "rm", "rmvb", "ts", "vob", "webm", "wmv",
        ],
    ),
    (
        "music",
        "Music",
        "cat-music",
        &[
            "aac", "aif", "aiff", "alac", "ape", "flac", "m4a", "mid", "mp3", "mpa", "oga", "ogg",
            "opus", "ra", "wav", "wma",
        ],
    ),
    (
        "documents",
        "Documents",
        "cat-documents",
        &[
            "csv", "doc", "docx", "epub", "md", "odp", "ods", "odt", "pdf", "pps", "ppt", "pptx",
            "rtf", "txt", "xls", "xlsx", "xps",
        ],
    ),
    (
        "programs",
        "Programs",
        "cat-programs",
        &[
            "apk", "appimage", "bin", "deb", "dmg", "exe", "flatpak", "jar", "msi", "msix", "msu",
            "pkg", "rpm", "run", "snap",
        ],
    ),
    (
        "compressed",
        "Compressed",
        "cat-compressed",
        &[
            "7z", "ace", "arj", "bz2", "cab", "gz", "gzip", "img", "iso", "lz", "lzh", "lzma",
            "r00", "r01", "rar", "sit", "sitx", "tar", "tbz", "tgz", "txz", "xz", "z", "zip",
            "zst",
        ],
    ),
    (
        "images",
        "Images",
        "cat-images",
        &[
            "avif", "bmp", "gif", "heic", "ico", "jpeg", "jpg", "png", "psd", "raw", "svg", "tif",
            "tiff", "webp",
        ],
    ),
    ("other", "Other", "cat-other", &[]),
    (
        "models",
        "AI models",
        "model",
        &[
            "gguf",
            "ggml",
            "safetensors",
            "onnx",
            "pt",
            "pth",
            "ckpt",
            "tflite",
            "model",
            "weights",
            "h5",
            "msgpack",
            "ot",
            "pb",
            "mlmodel",
        ],
    ),
];

/// A file name whose content is never a web page: programs, archives and disk images, media and
/// binary documents. A small HTML answer for one is an error or check page, not the file.
pub fn is_binary_file_name(name: &str) -> bool {
    const TEXT: &[&str] = &["csv", "md", "rtf", "svg", "txt"];
    let Some(ext) = Path::new(name).extension().and_then(|e| e.to_str()) else {
        return false;
    };
    let ext = ext.to_ascii_lowercase();
    !TEXT.contains(&ext.as_str())
        && BUILTIN
            .iter()
            .any(|(id, _, _, exts)| *id != OTHER && exts.contains(&ext.as_str()))
}

pub fn builtin_categories() -> Vec<Category> {
    BUILTIN
        .iter()
        .enumerate()
        .map(|(i, (id, name, icon, exts))| Category {
            id: (*id).into(),
            name: (*name).into(),
            icon: (*icon).into(),
            extensions: exts.iter().map(|e| e.to_string()).collect(),
            save_dir: None,
            builtin: true,
            position: i as i64,
        })
        .collect()
}

/// Lower-case extension of a file name without the dot (`"Movie.MKV"` → `"mkv"`).
pub fn extension_of(file_name: &str) -> Option<String> {
    Path::new(file_name)
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .filter(|e| !e.is_empty())
}

/// Hosts whose `.bin` files are model weights, not programs.
const MODEL_HOSTS: &[&str] = &[
    "huggingface.co",
    "cdn-lfs.huggingface.co",
    "hf-mirror.com",
    "cdn-lfs.hf-mirror.com",
    "modelscope.cn",
    "kaggle.com",
    "raw.githubusercontent.com",
];

fn looks_like_weights(file_name: &str, url: &str) -> bool {
    let name = file_name.to_ascii_lowercase();
    if [
        "pytorch",
        "weight",
        "model",
        "ckpt",
        "checkpoint",
        "shard",
        "rank",
    ]
    .iter()
    .any(|w| name.contains(w))
    {
        return true;
    }
    url::Url::parse(url)
        .ok()
        .and_then(|u| u.host_str().map(str::to_ascii_lowercase))
        .is_some_and(|h| {
            MODEL_HOSTS
                .iter()
                .any(|s| h == *s || h.ends_with(&format!(".{s}")))
        })
}

/// Pick the category for a file. Custom categories win over built-ins so users can
/// override (e.g. a "Linux ISOs" category claiming `iso`).
pub fn classify(categories: &[Category], file_name: &str) -> String {
    let Some(ext) = extension_of(file_name) else {
        return OTHER.into();
    };
    let matches = |c: &&Category| c.extensions.iter().any(|e| e.eq_ignore_ascii_case(&ext));
    categories
        .iter()
        .filter(|c| !c.builtin)
        .find(matches)
        .or_else(|| categories.iter().filter(|c| c.builtin).find(matches))
        .map(|c| c.id.clone())
        .unwrap_or_else(|| OTHER.into())
}

/// [`classify`], but a `.bin` that looks like model weights (PyTorch names, model hosts)
/// goes to AI models instead of Programs.
pub fn classify_url(categories: &[Category], file_name: &str, url: &str) -> String {
    if extension_of(file_name).as_deref() == Some("bin")
        && looks_like_weights(file_name, url)
        && categories.iter().any(|c| c.id == MODELS)
    {
        return MODELS.into();
    }
    classify(categories, file_name)
}

/// Folder where a category's files are saved. Every category (including Other) gets its
/// own subfolder, so the root only ever holds category folders — never loose files.
pub fn save_dir_for(
    category: Option<&Category>,
    default_dir: &Path,
    use_category_folders: bool,
) -> PathBuf {
    match category {
        Some(c) => match &c.save_dir {
            Some(dir) => dir.clone(),
            None if use_category_folders => default_dir.join(folder_name(c)),
            None => default_dir.to_path_buf(),
        },
        None => default_dir.to_path_buf(),
    }
}

/// A category's folder name: its display name, sanitized so it is always a single safe
/// path segment (no separators, reserved names or trailing dots).
pub fn folder_name(c: &Category) -> String {
    let clean: String = c
        .name
        .chars()
        .map(|ch| {
            if matches!(
                ch,
                '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' | '\0'
            ) || ch.is_control()
            {
                '_'
            } else {
                ch
            }
        })
        .collect();
    let clean = clean.trim().trim_matches('.').trim();
    let clean = if clean.is_empty() { &c.id } else { clean };
    // Windows refuses these as folder names.
    const RESERVED: &[&str] = &[
        "con", "prn", "aux", "nul", "com1", "com2", "com3", "com4", "com5", "com6", "com7", "com8",
        "com9", "lpt1", "lpt2", "lpt3", "lpt4", "lpt5", "lpt6", "lpt7", "lpt8", "lpt9",
    ];
    if RESERVED.contains(&clean.to_ascii_lowercase().as_str()) {
        format!("{clean}_files")
    } else {
        clean.to_string()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn classification() {
        let mut cats = builtin_categories();
        assert_eq!(classify(&cats, "movie.MKV"), "video");
        assert_eq!(classify(&cats, "setup.exe"), "programs");
        assert_eq!(classify(&cats, "weights.SAFETENSORS"), "models");
        assert_eq!(classify(&cats, "tiny.gguf"), "models");
        assert_eq!(classify(&cats, "archive.tar.gz"), "compressed");
        assert_eq!(classify(&cats, "README"), "other");
        assert_eq!(classify(&cats, "weird.xyz"), "other");
        cats.push(Category {
            id: "isos".into(),
            name: "ISOs".into(),
            extensions: vec!["iso".into()],
            ..Default::default()
        });
        assert_eq!(classify(&cats, "ubuntu.iso"), "isos");
    }

    #[test]
    fn weights_bin_goes_to_models() {
        let cats = builtin_categories();
        assert_eq!(
            classify_url(
                &cats,
                "pytorch_model.bin",
                "https://example.com/pytorch_model.bin"
            ),
            "models"
        );
        assert_eq!(
            classify_url(
                &cats,
                "00001.bin",
                "https://huggingface.co/org/model/resolve/main/00001.bin"
            ),
            "models"
        );
        assert_eq!(
            classify_url(&cats, "firmware.bin", "https://example.com/fw/firmware.bin"),
            "programs"
        );
        assert_eq!(
            classify_url(&cats, "model.h5", "https://example.com/m.h5"),
            "models"
        );
        assert_eq!(
            classify_url(&cats, "net.pb", "https://example.com/n.pb"),
            "models"
        );
    }

    #[test]
    fn save_dirs() {
        let cats = builtin_categories();
        let root = Path::new("/dl");
        assert_eq!(
            save_dir_for(cats.first(), root, true),
            Path::new("/dl/Video")
        );
        let other = cats.iter().find(|c| c.id == OTHER).unwrap();
        assert_eq!(
            save_dir_for(Some(other), root, true),
            Path::new("/dl/Other")
        );
        assert_eq!(save_dir_for(cats.first(), root, false), Path::new("/dl"));
        assert_eq!(save_dir_for(None, root, true), Path::new("/dl"));
        // Folder names are single safe segments, never raw display text.
        let tricky = Category {
            id: "x".into(),
            name: "../con".into(),
            ..Default::default()
        };
        assert_eq!(folder_name(&tricky), "_con");
        let reserved = Category {
            id: "y".into(),
            name: "CON".into(),
            ..Default::default()
        };
        assert_eq!(folder_name(&reserved), "CON_files");
    }
}
