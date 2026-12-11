//! A small, forgiving reader for Valve's KeyValues text format, the format of `libraryfolders.vdf` and
//! `appmanifest_*.acf`.
//!
//! This only reads. It accepts what Steam writes (tab separated quoted strings, `{ }` blocks, `//` comments, a possible
//! UTF-8 byte order mark) and rejects anything malformed with an error instead of guessing, because Steam rewrites
//! these files while it runs and a half-written file must never be mistaken for a real one.

/// A value is either a string or a nested block of key/value pairs.
#[derive(Debug, Clone, PartialEq)]
pub enum Value {
    Str(String),
    Obj(Obj),
}

/// A block of key/value pairs. Order is kept and duplicate keys are allowed, as in the file.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct Obj(pub Vec<(String, Value)>);

impl Obj {
    /// First value stored under `key`. Keys compare ASCII case-insensitively, as Steam's own parser does.
    pub fn get(&self, key: &str) -> Option<&Value> {
        self.0.iter().find(|(k, _)| k.eq_ignore_ascii_case(key)).map(|(_, v)| v)
    }
    pub fn str(&self, key: &str) -> Option<&str> {
        match self.get(key) {
            Some(Value::Str(s)) => Some(s),
            _ => None,
        }
    }
    pub fn obj(&self, key: &str) -> Option<&Obj> {
        match self.get(key) {
            Some(Value::Obj(o)) => Some(o),
            _ => None,
        }
    }
    pub fn iter(&self) -> impl Iterator<Item = &(String, Value)> {
        self.0.iter()
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParseError {
    /// 1-based line where parsing stopped
    pub line: usize,
    pub msg: &'static str,
}

impl std::fmt::Display for ParseError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{} (line {})", self.msg, self.line)
    }
}

/// Deeper than any real Steam file; stops a hostile file from exhausting the stack.
const MAX_DEPTH: usize = 32;

#[derive(Debug, PartialEq)]
enum Tok {
    Str(String),
    Open,
    Close,
}

struct Lexer<'a> {
    chars: std::iter::Peekable<std::str::Chars<'a>>,
    line: usize,
}

impl<'a> Lexer<'a> {
    fn new(src: &'a str) -> Self {
        Lexer { chars: src.strip_prefix('\u{feff}').unwrap_or(src).chars().peekable(), line: 1 }
    }

    fn bump(&mut self) -> Option<char> {
        let c = self.chars.next();
        if c == Some('\n') {
            self.line += 1;
        }
        c
    }

    fn next(&mut self) -> Result<Option<Tok>, ParseError> {
        loop {
            match self.chars.peek().copied() {
                None => return Ok(None),
                Some(c) if c.is_whitespace() => {
                    self.bump();
                }
                Some('/') => {
                    self.bump();
                    if self.chars.peek() == Some(&'/') {
                        while let Some(c) = self.bump() {
                            if c == '\n' {
                                break;
                            }
                        }
                    } else {
                        return Err(ParseError { line: self.line, msg: "stray '/'" });
                    }
                }
                Some('{') => {
                    self.bump();
                    return Ok(Some(Tok::Open));
                }
                Some('}') => {
                    self.bump();
                    return Ok(Some(Tok::Close));
                }
                Some('"') => {
                    self.bump();
                    return self.quoted().map(|s| Some(Tok::Str(s)));
                }
                Some(_) => return Ok(Some(Tok::Str(self.bare()))),
            }
        }
    }

    fn quoted(&mut self) -> Result<String, ParseError> {
        let start = self.line;
        let mut s = String::new();
        loop {
            match self.bump() {
                None => return Err(ParseError { line: start, msg: "unterminated string" }),
                Some('"') => return Ok(s),
                Some('\\') => match self.chars.peek().copied() {
                    Some('n') => { self.bump(); s.push('\n'); }
                    Some('t') => { self.bump(); s.push('\t'); }
                    Some('\\') => { self.bump(); s.push('\\'); }
                    Some('"') => { self.bump(); s.push('"'); }
                    /* An unknown escape keeps the backslash, so a path someone wrote with single backslashes survives. */
                    _ => s.push('\\'),
                },
                Some(c) => s.push(c),
            }
        }
    }

    /// Unquoted token: runs to whitespace, a brace or a quote.
    fn bare(&mut self) -> String {
        let mut s = String::new();
        while let Some(&c) = self.chars.peek() {
            if c.is_whitespace() || matches!(c, '{' | '}' | '"') {
                break;
            }
            s.push(c);
            self.bump();
        }
        s
    }
}

/// Parse a whole file into its top-level block. A file is a list of `"key" "value"` and `"key" { ... }` entries.
pub fn parse(src: &str) -> Result<Obj, ParseError> {
    let mut lx = Lexer::new(src);
    let root = block(&mut lx, 0, true)?;
    Ok(root)
}

fn block(lx: &mut Lexer, depth: usize, top: bool) -> Result<Obj, ParseError> {
    if depth > MAX_DEPTH {
        return Err(ParseError { line: lx.line, msg: "nested too deeply" });
    }
    let mut pairs = Vec::new();
    loop {
        let key = match lx.next()? {
            None if top => return Ok(Obj(pairs)),
            None => return Err(ParseError { line: lx.line, msg: "file ends inside a block" }),
            Some(Tok::Close) if !top => return Ok(Obj(pairs)),
            Some(Tok::Close) => return Err(ParseError { line: lx.line, msg: "unmatched '}'" }),
            Some(Tok::Open) => return Err(ParseError { line: lx.line, msg: "'{' without a key" }),
            Some(Tok::Str(k)) => k,
        };
        match lx.next()? {
            Some(Tok::Str(v)) => pairs.push((key, Value::Str(v))),
            Some(Tok::Open) => {
                let inner = block(lx, depth + 1, false)?;
                pairs.push((key, Value::Obj(inner)));
            }
            Some(Tok::Close) => return Err(ParseError { line: lx.line, msg: "key without a value" }),
            None => return Err(ParseError { line: lx.line, msg: "file ends after a key" }),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_flat_pairs_and_nested_blocks() {
        let o = parse("\"AppState\"\n{\n\t\"appid\"\t\t\"620\"\n\t\"UserConfig\"\n\t{\n\t\t\"language\"\t\t\"english\"\n\t}\n}\n").unwrap();
        let s = o.obj("AppState").unwrap();
        assert_eq!(s.str("appid"), Some("620"));
        assert_eq!(s.obj("UserConfig").unwrap().str("language"), Some("english"));
    }

    #[test]
    fn keys_are_case_insensitive_and_duplicates_keep_order() {
        let o = parse("\"a\" \"1\" \"A\" \"2\"").unwrap();
        assert_eq!(o.str("A"), Some("1"));
        assert_eq!(o.iter().count(), 2);
    }

    #[test]
    fn handles_escapes_comments_bom_and_bare_tokens() {
        let o = parse("\u{feff}// header\n\"p\" \"C:\\\\Games\\\\Steam\" // trailing\nbare value\n\"q\" \"say \\\"hi\\\"\\n\"").unwrap();
        assert_eq!(o.str("p"), Some("C:\\Games\\Steam"));
        assert_eq!(o.str("bare"), Some("value"));
        assert_eq!(o.str("q"), Some("say \"hi\"\n"));
    }

    #[test]
    fn unknown_escapes_keep_the_backslash() {
        let o = parse("\"p\" \"D:\\SteamLibrary\"").unwrap();
        assert_eq!(o.str("p"), Some("D:\\SteamLibrary"));
    }

    #[test]
    fn strings_may_span_lines_and_empty_values_are_fine() {
        let o = parse("\"k\" \"\"\n\"m\" \"a\nb\"").unwrap();
        assert_eq!(o.str("k"), Some(""));
        assert_eq!(o.str("m"), Some("a\nb"));
    }

    #[test]
    fn an_empty_file_is_an_empty_block() {
        assert_eq!(parse("").unwrap(), Obj::default());
        assert_eq!(parse("  \n// nothing\n").unwrap(), Obj::default());
    }

    #[test]
    fn half_written_files_are_errors() {
        assert!(parse("\"AppState\"\n{\n\t\"appid\"\t\t\"620\"").is_err(), "block never closed");
        assert!(parse("\"AppState\"\n{\n\t\"appid\"\t\t\"62").is_err(), "string cut off");
        assert!(parse("\"AppState\"").is_err(), "key with nothing after it");
        assert!(parse("\"a\" \"b\" }").is_err(), "stray close");
        assert!(parse("{ \"a\" \"b\" }").is_err(), "block without a key");
        assert!(parse("\"a\" }").is_err(), "key then close");
    }

    #[test]
    fn errors_name_the_line() {
        let e = parse("\"a\" \"b\"\n\"c\" {\n").unwrap_err();
        assert_eq!(e.line, 3);
    }

    #[test]
    fn deep_nesting_is_refused_not_a_stack_overflow() {
        let src = "\"k\" {".repeat(10_000);
        assert_eq!(parse(&src).unwrap_err().msg, "nested too deeply");
    }
}
