use url::Url;

/// A Telegram message location that can be resolved only by an already-authorized local client.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TelegramLink {
    pub peer: TelegramPeer,
    pub message_id: i32,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum TelegramPeer {
    Username(String),
    /// Bare channel id from `t.me/c/<channel>/<message>`.
    PrivateChannel(i64),
}

/// Parse message links accepted by the local Telegram connector.
///
/// Invite links and links that do not identify a message are deliberately rejected. The
/// connector never attempts to join chats or use a user's session for anything except the
/// explicitly pasted message link.
pub fn parse_telegram_link(input: &str) -> Result<TelegramLink, String> {
    let input = input.trim();
    let normalized = if input.starts_with("t.me/") || input.starts_with("telegram.me/") {
        format!("https://{input}")
    } else {
        input.to_string()
    };
    let url = Url::parse(&normalized).map_err(|_| "Paste a valid Telegram message link")?;
    if url.scheme() == "tg" {
        if url.host_str() != Some("privatepost") {
            return Err("This Telegram link does not point to a message".into());
        }
        let mut channel = None;
        let mut post = None;
        for (key, value) in url.query_pairs() {
            match key.as_ref() {
                "channel" => channel = value.parse::<i64>().ok(),
                "post" => post = value.parse::<i32>().ok(),
                _ => {}
            }
        }
        return match (channel, post) {
            (Some(channel), Some(message_id)) if channel > 0 && message_id > 0 => {
                Ok(TelegramLink {
                    peer: TelegramPeer::PrivateChannel(channel),
                    message_id,
                })
            }
            _ => Err("This Telegram message link is incomplete".into()),
        };
    }

    if !matches!(url.scheme(), "https" | "http")
        || !matches!(
            url.host_str(),
            Some("t.me" | "telegram.me" | "www.t.me" | "www.telegram.me")
        )
    {
        return Err("Paste a Telegram message link".into());
    }
    let parts = url
        .path_segments()
        .map(|segments| segments.filter(|part| !part.is_empty()).collect::<Vec<_>>())
        .unwrap_or_default();
    if parts.len() == 3 && parts[0] == "c" {
        let channel = parts[1]
            .parse::<i64>()
            .map_err(|_| "This Telegram channel link is invalid")?;
        let message_id = parts[2]
            .parse::<i32>()
            .map_err(|_| "This Telegram message link is invalid")?;
        if channel <= 0 || message_id <= 0 {
            return Err("This Telegram message link is invalid".into());
        }
        return Ok(TelegramLink {
            peer: TelegramPeer::PrivateChannel(channel),
            message_id,
        });
    }

    let (username_index, message_index) = if parts.first() == Some(&"s") {
        (1, 2)
    } else {
        (0, 1)
    };
    let username = parts
        .get(username_index)
        .filter(|name| !name.starts_with('+') && **name != "joinchat")
        .ok_or("This Telegram link does not identify a message")?;
    let message_id = parts
        .get(message_index)
        .ok_or("This Telegram link does not identify a message")?
        .parse::<i32>()
        .map_err(|_| "This Telegram message link is invalid")?;
    if message_id <= 0 || username.is_empty() || username.len() > 64 {
        return Err("This Telegram message link is invalid".into());
    }
    Ok(TelegramLink {
        peer: TelegramPeer::Username((*username).to_string()),
        message_id,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_public_and_private_message_links() {
        assert_eq!(
            parse_telegram_link("https://t.me/example_channel/42").unwrap(),
            TelegramLink {
                peer: TelegramPeer::Username("example_channel".into()),
                message_id: 42,
            }
        );
        assert_eq!(
            parse_telegram_link("https://t.me/c/123456789/42?single").unwrap(),
            TelegramLink {
                peer: TelegramPeer::PrivateChannel(123456789),
                message_id: 42,
            }
        );
        assert_eq!(
            parse_telegram_link("tg://privatepost?channel=123456789&post=42").unwrap(),
            TelegramLink {
                peer: TelegramPeer::PrivateChannel(123456789),
                message_id: 42,
            }
        );
        assert_eq!(
            parse_telegram_link("t.me/s/example_channel/42")
                .unwrap()
                .message_id,
            42
        );
    }

    #[test]
    fn rejects_invites_and_non_telegram_urls() {
        assert!(parse_telegram_link("https://t.me/+invitehash").is_err());
        assert!(parse_telegram_link("https://example.com/c/123/42").is_err());
        assert!(parse_telegram_link("https://t.me/example_channel").is_err());
        assert!(parse_telegram_link("https://t.me/c/0/42").is_err());
    }
}
