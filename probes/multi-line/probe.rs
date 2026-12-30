// Multi-line queries offline probe (exploratory, NOT production code).
//
// Compares the two enclosing-scope candidates for a target range
// [a, b] (1-based, inclusive) under ScopeFolio v0.2 geometry:
//
//   leaf-union:  leaves j(a)..=j(b) union, expanded by o = floor(r*t)
//   raw-span:    [a-o, b+o], clamped to [1, n]
//
// Geometry helpers are re-implemented here in ~30 lines from
// docs/SPEC_v0.2.0.md §8-§11 (the production code is src/partition.rs
// and src/lib.rs); the probe only needs leaf indices.
//
// Build & run:  rustc -O probes/multi-line/probe.rs -o /tmp/probe && /tmp/probe
// No LLM, no I/O. Deterministic.

fn leaf_count(n: usize, t: usize) -> usize {
    let q = n / t;
    let rem = n % t;
    (q + usize::from(rem >= t / 2 + t % 2)).max(1)
}

/// Leaf index containing 1-based `line`: j = ceil(line * k / n) - 1.
fn leaf_index(n: usize, k: usize, line: usize) -> usize {
    ((line as u128 * k as u128).div_ceil(n as u128) as usize) - 1
}

fn leaf_interval(n: usize, k: usize, j: usize) -> (usize, usize) {
    ((n as u128 * j as u128 / k as u128) as usize + 1,
     (n as u128 * (j + 1) as u128 / k as u128) as usize)
}

fn leaf_union(n: usize, t: usize, r: f64, a: usize, b: usize) -> (usize, usize) {
    let k = leaf_count(n, t);
    let (s, _) = leaf_interval(n, k, leaf_index(n, k, a));
    let (_, e) = leaf_interval(n, k, leaf_index(n, k, b));
    let o = (t as f64 * r).floor() as usize;
    (s.saturating_sub(o).max(1), (e + o).min(n))
}

fn raw_span(n: usize, t: usize, r: f64, a: usize, b: usize) -> (usize, usize) {
    let o = (t as f64 * r).floor() as usize;
    (a.saturating_sub(o).max(1), (b + o).min(n))
}

/// Leaves a single-line caller would need to cover [a, b] fully.
fn leaves_intersecting(n: usize, t: usize, a: usize, b: usize) -> usize {
    let k = leaf_count(n, t);
    leaf_index(n, k, b) - leaf_index(n, k, a) + 1
}

fn main() {
    // --- Cases A-D (t = 400, r = 0 unless stated) -------------------------
    let cases: [(&str, usize, usize, f64, usize, usize); 8] = [
        ("A  same leaf",        1000, 400, 0.0, 100, 200),
        ("B  crosses boundary", 1000, 400, 0.0, 330, 340),
        ("C  narrow at edge",   1000, 400, 0.0, 332, 334),
        ("D  spans 3 leaves",   1000, 400, 0.0, 100, 900),
        ("B  r=0.1",            1000, 400, 0.1, 330, 340),
        ("D  r=0.1",            1000, 400, 0.1, 100, 900),
        ("D2 spans 5 leaves",   2000, 400, 0.0, 200, 1900),
        ("D3 tiny span, big n", 10000, 400, 0.0, 4990, 5010),
    ];
    println!("| Case | n | range | leaves hit | leaf-union | raw+offset | union lines | raw lines | union excess | raw excess | single-line calls to cover |");
    println!("|---|---|---|---|---|---|---:|---:|---:|---:|---:|");
    for (name, n, t, r, a, b) in cases {
        let u = leaf_union(n, t, r, a, b);
        let s = raw_span(n, t, r, a, b);
        let span_len = b - a + 1;
        assert!(u.0 <= a && b <= u.1, "union must contain range");
        assert!(s.0 <= a && b <= s.1, "raw must contain range");
        println!(
            "| {} | {} | {}-{} | {} | {}-{} | {}-{} | {} | {} | {} | {} | {} |",
            name, n, a, b, leaves_intersecting(n, t, a, b),
            u.0, u.1, s.0, s.1,
            u.1 - u.0 + 1, s.1 - s.0 + 1,
            (u.1 - u.0 + 1) - span_len, (s.1 - s.0 + 1) - span_len,
            leaves_intersecting(n, t, a, b),
        );
    }

    // --- Single-line compatibility: [line, line] == current leaf scope ---
    let mut checked = 0usize;
    for &n in &[1usize, 100, 453, 599, 600, 1000, 1200, 2000, 10000] {
        for &t in &[200usize, 400] {
            for line in 1..=n {
                let k = leaf_count(n, t);
                let expected = leaf_interval(n, k, leaf_index(n, k, line));
                assert_eq!(leaf_union(n, t, 0.0, line, line), expected,
                    "single-line mismatch n={n} t={t} line={line}");
                checked += 1;
            }
        }
    }
    println!("\nsingle-line compatibility: {checked} (n, t, line) cases, all identical to leaf scope");

    // --- Union returns the whole file iff range touches first+last leaf --
    // (the D-case concern: no internal cap stops this)
    let n = 1000usize;
    let k = leaf_count(n, 400);
    let mut whole = 0usize;
    for a in 1..=n {
        for b in a..=n {
            if leaf_union(n, 400, 0.0, a, b) == (1, n) { whole += 1; }
        }
    }
    println!("n=1000, t=400: {whole} of {} ranges map to the whole file under leaf-union",
             n * (n + 1) / 2);
    let _ = k;
}
