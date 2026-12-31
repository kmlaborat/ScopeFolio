use super::render;

/// Execute the read command.
/// Returns 0 on success, 1 on error.
pub fn execute(
    file: &str,
    line: Option<usize>,
    span: Option<&str>,
    partition_lines: usize,
    offset_ratio: f64,
) -> i32 {
    let result = match (line, span) {
        (Some(line), None) => scopefolio::read(file, line, partition_lines, offset_ratio),
        (None, Some(span)) => match parse_span(span) {
            Some((start, end)) => scopefolio::read_span(file, start, end, partition_lines, offset_ratio),
            None => {
                eprintln!("INVALID_SPAN");
                return 1;
            }
        },
        _ => {
            // Unreachable when the CLI conflicts constraint holds, but
            // keep the command total for direct callers.
            eprintln!("INVALID_SPAN");
            return 1;
        }
    };
    match result {
        Err(e) => {
            eprintln!("{}", e);
            1
        }
        Ok(result) => {
            print!("{}", render::render(file, &result));
            0
        }
    }
}

/// Parse a `--span "a:b"` argument (1-based, inclusive).
fn parse_span(span: &str) -> Option<(usize, usize)> {
    let (a, b) = span.split_once(':')?;
    Some((a.trim().parse().ok()?, b.trim().parse().ok()?))
}
