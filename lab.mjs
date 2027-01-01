// SPDX-License-Identifier: Apache-2.0
// Every row has a generated id (one-based input position) and one integer x.
import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { isBuiltin } from 'node:module';
import initSqlJs from 'sql.js';

const specs = [
  {
    id: 'antijoin', title: 'A missing blocklist match',
    question: 'Why does NOT IN reject an unlisted value when the blocklist contains NULL?',
    domain: [null, 1, 2], min: 1,
    sql: 'SELECT 2 WHERE 2 NOT IN (SELECT x FROM t)',
    fix: 'SELECT 2 WHERE NOT EXISTS (SELECT 1 FROM t WHERE x = 2)',
    oracle: xs => xs.includes(2) ? [] : [[2]],
    why: 'A missing blocklist value is not a match. A NULL comparison can make NOT IN unknown, which WHERE discards. The candidate is the non-null constant 2. Decide separately how to treat a nullable candidate.'
  },
  {
    id: 'streak', title: 'The interrupted alarm',
    question: 'Why did a reset between two alarms still trigger a consecutive fault alert?',
    domain: [1, 0, 2], min: 3,
    sql: 'SELECT count(*) >= 2 FROM t WHERE x = 1',
    fix: 'SELECT EXISTS (SELECT 1 FROM (SELECT x, lag(x) OVER (ORDER BY id) AS prev FROM t) WHERE x = 1 AND prev = 1)',
    oracle: xs => [[Number(xs.some((v,i) => v === 1 && xs[i-1] === 1))]],
    why: 'The alert needs adjacent alarms (1). Either a reset (0) or service (2) interrupts a run. Filtering first hides interruptions. Evaluate LAG on the complete stream, then test neighboring values.'
  },
  {
    id: 'unknowns', title: 'An invisible category',
    question: 'Why does COUNT DISTINCT lose the unknown category when NULL should count once?',
    domain: [null, 0, 1], min: 1,
    sql: 'SELECT count(DISTINCT x) FROM t',
    fix: 'SELECT count(*) FROM (SELECT DISTINCT x FROM t)',
    oracle: xs => [[new Set(xs).size]],
    why: 'There is one category for all missing values. COUNT applied to a column skips NULL. Count the rows after deduplication instead. A sentinel such as 0 could collide with real data.'
  },
  {
    id: 'fraction', title: 'The truncated mean',
    question: 'Why does an integer SUM divided by COUNT lose a fractional average in SQLite?',
    domain: [0, 1, 3], min: 2,
    sql: 'SELECT sum(x) / count(x) FROM t',
    fix: 'SELECT avg(x) FROM t',
    oracle: xs => [[xs.length ? xs.reduce((a,b) => a+b,0)/xs.length : null]],
    why: 'Both operands can be integers, so a non-integral quotient is truncated. AVG returns a floating-point mean or NULL for no observations. This example does not require exact decimal arithmetic.'
  },
  {
    id: 'multiplicity', title: 'A duplicate goes missing',
    question: 'Why does EXCEPT erase repeated readings while filtering out zero?',
    domain: [1, 0, 2], min: 2,
    sql: 'SELECT x FROM t EXCEPT SELECT 0 ORDER BY x',
    fix: 'SELECT x FROM t WHERE x <> 0 ORDER BY x',
    oracle: xs => xs.filter(x => x !== 0).sort((a,b) => a-b).map(x => [x]),
    why: 'Repeated readings are separate observations. EXCEPT produces distinct rows. A row predicate keeps every nonzero occurrence. The domain here excludes missing readings.'
  },
  {
    id: 'recency', title: 'Highest is not latest',
    question: 'Which reading is the last known value if measurements fall or go missing?',
    domain: [2, 1, null], min: 2,
    sql: 'SELECT max(x) FROM t',
    fix: 'SELECT (SELECT x FROM t WHERE x IS NOT NULL ORDER BY id DESC LIMIT 1)',
    oracle: xs => [[xs.findLast(x => x !== null) ?? null]],
    why: 'The id is chronological. MAX orders by magnitude. Search backwards for a present value. The outer SELECT keeps one NULL result even if the table is empty.'
  },
  {
    id: 'transitions', title: 'A silent state transition',
    question: 'How can LAG miss a transition from an unknown state to a known state?',
    domain: [null, 1, 0], min: 2,
    sql: 'SELECT id FROM (SELECT id, x, lag(x) OVER (ORDER BY id) AS prev FROM t) WHERE id > 1 AND x <> prev ORDER BY id',
    fix: 'SELECT id FROM (SELECT id, x, lag(x) OVER (ORDER BY id) AS prev FROM t) WHERE id > 1 AND x IS NOT prev ORDER BY id',
    oracle: xs => xs.flatMap((x,i) => i > 0 && x !== xs[i-1] ? [[i+1]] : []),
    why: 'Count entry into and exit from the unknown state, but ignore the first observation. IS NOT compares NULL safely in SQLite. The id > 1 guard assumes contiguous ids starting at one.'
  }
];

function* inputs(domain, n) {
  if (n === 0) { yield []; return; }
  for (const prefix of inputs(domain, n-1))
    for (const x of domain) yield [...prefix, x];
}

function trial(query, spec, bound) {
  const {oracle, min, domain, ...info} = spec;
  const counts = [], variations = [];
  let witness;
  for (let size=0; size<=bound; size++) {
    let tested = 0, wrong = 0;
    for (const rows of inputs(domain, size)) {
      query('DELETE FROM t');
      rows.forEach((x,i) => query('INSERT INTO t VALUES (?, ?)', [i+1,x]));
      const got = query(spec.sql), want = oracle(rows);
      assert.deepEqual(query(spec.fix), want, spec.id+' repair failed at '+JSON.stringify(rows));
      const sample = {rows,got,want};
      variations.push(sample);
      tested++;
      if (!isDeepStrictEqual(got, want)) {
        wrong++;
        witness ??= sample;
      }
    }
    assert.equal(tested, domain.length ** size);
    counts.push({tested,wrong});
  }
  assert.equal(witness?.rows.length, min, spec.id+' minimum changed');
  assert(counts.slice(0,min).every(c => !c.wrong));
  return {...info,domain,bound,witness,counts,variations};
}

function suite(query) {
  query('CREATE TABLE t(id INTEGER PRIMARY KEY, x INTEGER) STRICT');
  return specs.map(spec => trial(query,spec,4));
}

export async function solve() {
  // The same pinned SQLite build works on the Node 20 host used by Knolo.
  const SQL = await initSqlJs();
  const wasm = new SQL.Database();
  let results;
  try {
    results = suite((sql, args = []) => wasm.exec(sql, args)[0]?.values ?? []);
  } finally { wasm.close(); }
  console.log('PASS SQLite (Wasm)');

  if (isBuiltin('node:sqlite')) {
    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(':memory:');
    try {
      // Each SELECT here returns one column. Earlier Node 22 lacks setReturnArrays.
      const native = suite((sql, args = []) =>
        db.prepare(sql).all(...args).map(row => Object.values(row)));
      assert.deepEqual(native, results, 'Native and Wasm SQLite disagree');
      console.log('PASS SQLite (native) matches Wasm on every input');
    } finally { db.close(); }
  }
  return results;
}

export function card(c) {
  const {rows,got,want} = c.witness;
  const smaller = c.counts.slice(0,rows.length).reduce((n,k)=>n+k.tested,0);
  return [
    '# '+c.title, c.question,
    'SQLite t(id INTEGER PRIMARY KEY, x INTEGER) STRICT. Assign ids 1 through n in input order.',
    'Smallest failing x sequence: '+JSON.stringify(rows)+'. Domain: '+JSON.stringify(c.domain)+'.',
    'Flawed SQL: '+c.sql, 'Actual rows: '+JSON.stringify(got),
    'Repaired SQL: '+c.fix, 'Expected rows: '+JSON.stringify(want),
    c.why, 'All '+smaller+' smaller inputs in this ordered domain agree. The repair matched a JavaScript reference on all 121 inputs through four rows. No claim beyond this domain.',
  ].join('\n\n')+'\n';
}
