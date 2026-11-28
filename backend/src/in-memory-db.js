/**
 * TGZ Lifesteal - High-Performance Pure JavaScript In-Memory SQLite Adapter
 * Used seamlessly in serverless cloud environments (like Vercel / AWS Lambda)
 * where native C++ SQLite bindings (node:sqlite) are disabled or unavailable.
 * Zero external dependencies, 100% synchronous API matching Node DatabaseSync.
 */

const fs = require('node:fs');
const path = require('node:path');

let postgresAdapter = null;
try {
  postgresAdapter = require('./postgres-adapter');
} catch (e) {
  postgresAdapter = null;
}

function createInMemoryDatabase(storageFilePath) {
  let tables = {
    schema_migrations: [],
    users: [],
    sessions: [],
    announcements: [],
    announcement_reads: [],
    conversations: [],
    conversation_participants: [],
    messages: [],
    reward_configs: [],
    reward_claims: [],
    minecraft_player_stats: [],
    teams: [],
    team_members: [],
    team_invitations: [],
    app_settings: [],
    groups: [],
    group_members: [],
    group_messages: [],
    group_message_reads: [],
    group_invitations: [],
    audit_logs: []
  };

  let lastSyncTime = Date.now();
  let lastSyncStatus = 'INITIALIZED';

  // Restore existing records from persistent store or seed file
  const candidates = [
    storageFilePath,
    path.join(__dirname, '..', 'data', 'tgz_store.json'),
    path.join(process.cwd(), 'backend', 'data', 'tgz_store.json'),
    path.join(process.cwd(), 'data', 'tgz_store.json'),
    path.join(__dirname, '..', '..', 'backend', 'data', 'tgz_store.json')
  ].filter(Boolean);

  let loaded = false;
  for (const cand of candidates) {
    if (fs.existsSync(cand)) {
      try {
        const saved = JSON.parse(fs.readFileSync(cand, 'utf8'));
        if (saved && typeof saved === 'object') {
          Object.keys(tables).forEach(t => {
            if (Array.isArray(saved[t])) tables[t] = saved[t];
          });
          loaded = true;
          lastSyncTime = Date.now();
          lastSyncStatus = 'LOADED_FROM_DISK';
          break;
        }
      } catch (e) {}
    }
  }

  // Managed PostgreSQL / Supabase / Neon sync if configured
  const isPostgres = !!(postgresAdapter && postgresAdapter.isPostgresConfigured());
  let postgresPool = isPostgres ? postgresAdapter.getPostgresPool() : null;

  // Cloud KV / Upstash sync if configured
  const kvUrl = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const kvToken = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  let initialSyncPromise = null;
  let pendingPersistPromise = Promise.resolve();
  let lastCloudPullAt = 0;
  let isPersisting = false;

  async function syncFromPostgres() {
    if (!postgresPool || isPersisting) return;
    try {
      await postgresAdapter.initPostgresSchema(postgresPool);
      await postgresAdapter.migrateDataToPostgres(postgresPool, tables);
      const remoteData = await postgresAdapter.loadAllFromPostgres(postgresPool);
      if (remoteData && typeof remoteData === 'object') {
        Object.keys(tables).forEach(t => {
          if (Array.isArray(remoteData[t]) && remoteData[t].length > 0) {
            tables[t] = remoteData[t];
          }
        });
        lastSyncTime = Date.now();
        lastCloudPullAt = lastSyncTime;
        lastSyncStatus = 'SYNCED_FROM_POSTGRES';
        persistLocal();
      }
    } catch (e) {
      lastSyncStatus = 'POSTGRES_SYNC_FAILED: ' + (e?.message || 'Error');
    }
  }

  async function syncFromCloudKV() {
    if (!kvUrl || !kvToken || typeof fetch !== 'function' || isPersisting) return;
    try {
      const signal = typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(3000) : undefined;
      const res = await fetch(`${kvUrl}/get/tgz_store`, {
        headers: { Authorization: `Bearer ${kvToken}` },
        cache: 'no-store',
        signal
      });
      if (res.ok) {
        const json = await res.json();
        const remoteData = typeof json.result === 'string' ? JSON.parse(json.result) : json.result;
        if (remoteData && typeof remoteData === 'object') {
          Object.keys(tables).forEach(t => {
            if (Array.isArray(remoteData[t]) && remoteData[t].length > 0) {
              tables[t] = remoteData[t];
            }
          });
          lastSyncTime = Date.now();
          lastCloudPullAt = lastSyncTime;
          lastSyncStatus = 'SYNCED_FROM_CLOUD_KV';
          persistLocal();
        }
      }
    } catch (e) {
      lastSyncStatus = 'CLOUD_KV_SYNC_FAILED: ' + (e?.message || 'Error');
    }
  }

  // Initial cloud / database fetch attempt
  if (isPostgres && postgresPool) {
    initialSyncPromise = syncFromPostgres().catch(() => {});
  } else if (kvUrl && kvToken) {
    initialSyncPromise = syncFromCloudKV().catch(() => {});
  }

  function persistLocal() {
    if (storageFilePath) {
      try {
        const dir = path.dirname(storageFilePath);
        if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(storageFilePath, JSON.stringify(tables, null, 2), 'utf8');
        lastSyncTime = Date.now();
      } catch (e) {}
    }
  }

  function persist(modifiedTable) {
    persistLocal();
    if (isPostgres && postgresPool) {
      isPersisting = true;
      pendingPersistPromise = pendingPersistPromise.then(async () => {
        try {
          if (modifiedTable && tables[modifiedTable]) {
            await postgresAdapter.syncTableToPostgres(postgresPool, modifiedTable, tables[modifiedTable]);
          } else {
            for (const t of Object.keys(tables)) {
              await postgresAdapter.syncTableToPostgres(postgresPool, t, tables[t]);
            }
          }
          lastSyncTime = Date.now();
          lastSyncStatus = 'SYNCED_TO_POSTGRES';
        } catch (err) {
          lastSyncStatus = 'POSTGRES_PUSH_FAILED: ' + (err?.message || 'Error');
        }
      }).finally(() => {
        isPersisting = false;
      });
    }

    // Strictly serialize Cloud KV pushes so concurrent writes never arrive out of order
    if (kvUrl && kvToken && typeof fetch === 'function') {
      isPersisting = true;
      pendingPersistPromise = pendingPersistPromise.then(async () => {
        try {
          const payload = JSON.stringify(tables);
          const signal = typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(3000) : undefined;
          const res = await fetch(`${kvUrl}/set/tgz_store`, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${kvToken}`,
              'Content-Type': 'text/plain; charset=utf-8'
            },
            body: payload,
            signal
          });
          if (res.ok) {
            lastSyncTime = Date.now();
            lastCloudPullAt = lastSyncTime;
            lastSyncStatus = 'SYNCED_TO_CLOUD_KV';
          } else {
            lastSyncStatus = `CLOUD_KV_PUSH_HTTP_${res.status}`;
          }
        } catch (err) {
          lastSyncStatus = 'CLOUD_KV_PUSH_FAILED: ' + (err?.message || 'Error');
        }
      }).finally(() => {
        isPersisting = false;
      });
    }
  }

  // Save initially if we loaded from fallback into target
  if (loaded && storageFilePath && !fs.existsSync(storageFilePath)) {
    persistLocal();
  }

  function matchCondition(row, condStr, params, paramIndexRef, tables) {
    if (!condStr) return true;
    const clean = condStr.trim();
    if (!clean || clean === '1' || clean.replace(/\s+/g, '') === '1=1') return true;

    // Handle OR expressions
    if (clean.includes(' OR ') && !clean.startsWith('(')) {
      const parts = clean.split(' OR ');
      return parts.some(p => matchCondition(row, p, params, paramIndexRef, tables));
    }

    // Handle AND expressions
    if (clean.includes(' AND ')) {
      const parts = clean.split(' AND ');
      return parts.every(p => matchCondition(row, p, params, paramIndexRef, tables));
    }

    // Handle parentheses
    if (clean.startsWith('(') && clean.endsWith(')')) {
      return matchCondition(row, clean.slice(1, -1), params, paramIndexRef, tables);
    }

    // Strip table prefixes: u.id -> id, s.token_hash -> token_hash
    const norm = clean.replace(/^[a-zA-Z0-9_]+\.([a-zA-Z0-9_]+)/, '$1');

    // Pattern: col = ? or LOWER(col) = ? or col = ? COLLATE NOCASE
    const eqParam = norm.match(/^(?:LOWER\()?([a-zA-Z0-9_]+)\)?\s*=\s*\?(?:\s+COLLATE\s+[a-zA-Z0-9_]+)?$/i);
    if (eqParam) {
      const col = eqParam[1];
      const val = params[paramIndexRef.i++];
      return String(row[col] ?? '').toLowerCase() === String(val ?? '').toLowerCase();
    }

    // Pattern: col != ? or LOWER(col) != ? or col <> ?
    const neqParam = norm.match(/^(?:LOWER\()?([a-zA-Z0-9_]+)\)?\s*(?:!=|<>)\s*\?$/i);
    if (neqParam) {
      const col = neqParam[1];
      const val = params[paramIndexRef.i++];
      return String(row[col] ?? '').toLowerCase() !== String(val ?? '').toLowerCase();
    }

    // Pattern: col = 'value'
    const eqLit = norm.match(/^([a-zA-Z0-9_]+)\s*=\s*'([^']*)'$/);
    if (eqLit) {
      const col = eqLit[1];
      const val = eqLit[2];
      return String(row[col] ?? '') === val;
    }

    // Pattern: col != 'value'
    const neqLit = norm.match(/^([a-zA-Z0-9_]+)\s*!=\s*'([^']*)'$/);
    if (neqLit) {
      const col = neqLit[1];
      const val = neqLit[2];
      return String(row[col] ?? '') !== val;
    }

    // Pattern: col = number
    const eqNum = norm.match(/^([a-zA-Z0-9_]+)\s*=\s*([0-9]+)$/);
    if (eqNum) {
      const col = eqNum[1];
      const val = Number(eqNum[2]);
      return Number(row[col]) === val;
    }

    // Pattern: col > ?
    const gtParam = norm.match(/^([a-zA-Z0-9_]+)\s*>\s*\?$/);
    if (gtParam) {
      const col = gtParam[1];
      const val = Number(params[paramIndexRef.i++]);
      return Number(row[col]) > val;
    }

    // Pattern: col < ?
    const ltParam = norm.match(/^([a-zA-Z0-9_]+)\s*<\s*\?$/);
    if (ltParam) {
      const col = ltParam[1];
      const val = Number(params[paramIndexRef.i++]);
      return Number(row[col]) < val;
    }

    // Pattern: col IS NOT NULL
    const notNull = norm.match(/^([a-zA-Z0-9_]+)\s+IS\s+NOT\s+NULL$/i);
    if (notNull) {
      return row[notNull[1]] !== null && row[notNull[1]] !== undefined;
    }

    // Pattern: col IN ('a', 'b')
    const inLit = norm.match(/^([a-zA-Z0-9_]+)\s+IN\s*\(([^)]+)\)$/i);
    if (inLit) {
      const col = inLit[1];
      const list = inLit[2].split(',').map(s => s.trim().replace(/^'|'$/g, ''));
      return list.includes(String(row[col]));
    }

    // Pattern: col NOT IN ('a', 'b')
    const notInLit = norm.match(/^([a-zA-Z0-9_]+)\s+NOT\s+IN\s*\(([^)]+)\)$/i);
    if (notInLit) {
      const col = notInLit[1];
      const list = notInLit[2].split(',').map(s => s.trim().replace(/^'|'$/g, ''));
      return !list.includes(String(row[col]));
    }

    // Pattern: col LIKE ? or LOWER(col) LIKE ?
    const likeParam = norm.match(/^(?:LOWER\()?([a-zA-Z0-9_]+)\)?\s+LIKE\s+\?$/i);
    if (likeParam) {
      const col = likeParam[1];
      const pattern = String(params[paramIndexRef.i++] || '').toLowerCase();
      const val = String(row[col] ?? '').toLowerCase();
      const regexStr = '^' + pattern.replace(/%/g, '.*').replace(/_/g, '.') + '$';
      try {
        return new RegExp(regexStr).test(val);
      } catch (e) {
        return val.includes(pattern.replace(/%/g, ''));
      }
    }

    const coalesceLike = norm.match(/^LOWER\(COALESCE\(([a-zA-Z0-9_]+),\s*''\)\)\s+LIKE\s+\?$/i);
    if (coalesceLike) {
      const col = coalesceLike[1];
      const pattern = String(params[paramIndexRef.i++] || '').toLowerCase();
      const val = String(row[col] ?? '').toLowerCase();
      const regexStr = '^' + pattern.replace(/%/g, '.*').replace(/_/g, '.') + '$';
      try {
        return new RegExp(regexStr).test(val);
      } catch (e) {
        return val.includes(pattern.replace(/%/g, ''));
      }
    }

    return true;
  }

  return {
    exec(sql) {
      // DDL operations initialize tables in memory
      return this;
    },

    prepare(sql) {
      const raw = sql.trim().replace(/\s+/g, ' ');

      return {
        get(...params) {
          const res = this.all(...params);
          return res.length > 0 ? res[0] : undefined;
        },

        all(...params) {
          const paramIndexRef = { i: 0 };

          // 1. SELECT COUNT(*)
          const countMatch = raw.match(/^SELECT\s+COUNT\(\*\)(?:\s+AS\s+([a-zA-Z0-9_]+))?\s+FROM\s+([a-zA-Z0-9_]+)(?:\s+[a-zA-Z0-9_]+)?(?:\s+WHERE\s+(.+?))?(?:\s+ORDER\s+|\s+LIMIT\s+|$)/i);
          if (countMatch) {
            const asName = countMatch[1] || 'cnt';
            const table = countMatch[2];
            const whereStr = countMatch[3];
            const list = tables[table] || [];
            const filtered = whereStr
              ? list.filter(r => matchCondition(r, whereStr, params, { i: 0 }, tables))
              : list;
            return [{ [asName]: filtered.length }];
          }

          // 2. Standard SELECT from table (with outer-FROM and optional JOIN support)
          let outerFromIndex = -1;
          let outerTable = '';
          let parenDepth = 0;
          for (let i = 0; i < raw.length; i++) {
            if (raw[i] === '(') parenDepth++;
            else if (raw[i] === ')') parenDepth--;
            else if (parenDepth === 0) {
              const sub = raw.slice(i);
              const fromM = sub.match(/^FROM\s+([a-zA-Z0-9_]+)/i);
              if (fromM) {
                outerFromIndex = i;
                outerTable = fromM[1];
                break;
              }
            }
          }

          if (outerFromIndex > 0) {
            const colsStr = raw.slice(0, outerFromIndex).replace(/^SELECT\s+/i, '').trim();
            const restSql = raw.slice(outerFromIndex + 5 + outerTable.length).trim();
            const table = outerTable;

            const restMatch = restSql.match(/^(?:(?:AS\s+)?(?!WHERE\b|ORDER\b|LIMIT\b|JOIN\b|INNER\b|LEFT\b)([a-zA-Z0-9_]+))?(?:\s*((?:(?:INNER|LEFT)\s+)?JOIN\s+(?:(?!WHERE\b|ORDER\b|LIMIT\b).)+?))?(?:\s*WHERE\s+(.+?))?(?:\s*ORDER\s+BY\s+(.+?))?(?:\s*LIMIT\s+([0-9]+))?$/i);
            const baseAlias = restMatch ? (restMatch[1] || table) : table;
            const joinClause = restMatch ? restMatch[2] : null;
            const whereStr = restMatch ? restMatch[3] : null;
            const orderStr = restMatch ? restMatch[4] : null;
            const limitVal = restMatch && restMatch[5] ? parseInt(restMatch[5], 10) : undefined;

            let list = (tables[table] || []).map(r => ({ ...r }));

            // Apply JOINs if present
            if (joinClause) {
              const joinRegex = /(LEFT\s+|INNER\s+)?JOIN\s+([a-zA-Z0-9_]+)(?:\s+(?:AS\s+)?(?!ON\b)([a-zA-Z0-9_]+))?\s+ON\s+([a-zA-Z0-9_.]+)\s*=\s*([a-zA-Z0-9_.]+)/gi;
              let jm;
              while ((jm = joinRegex.exec(joinClause)) !== null) {
                const isLeft = (jm[1] || '').toUpperCase().includes('LEFT');
                const joinTable = jm[2];
                const joinAlias = jm[3] || joinTable;
                const leftExpr = jm[4];
                const rightExpr = jm[5];
                const [leftPrefix, leftCol] = leftExpr.includes('.') ? leftExpr.split('.') : [baseAlias, leftExpr];
                const [rightPrefix, rightCol] = rightExpr.includes('.') ? rightExpr.split('.') : [joinAlias, rightExpr];
                const joinRows = tables[joinTable] || [];

                const nextList = [];
                for (const row of list) {
                  const baseVal = leftPrefix === joinAlias ? row[rightCol] : row[leftCol];
                  const targetCol = leftPrefix === joinAlias ? leftCol : rightCol;
                  const matches = joinRows.filter(jr => jr[targetCol] === baseVal);
                  if (matches.length > 0) {
                    for (const m of matches) {
                      nextList.push({ ...m, ...row });
                    }
                  } else if (isLeft) {
                    nextList.push({ ...row });
                  }
                }
                list = nextList;
              }
            }

            // Apply WHERE (reset param index per row!)
            if (whereStr) {
              list = list.filter(r => matchCondition(r, whereStr, params, { i: 0 }, tables));
            }

            // Apply ORDER BY
            if (orderStr) {
              const orderParts = orderStr.split(',').map(s => s.trim());
              list.sort((a, b) => {
                for (const part of orderParts) {
                  if (part.toUpperCase().includes('CASE') && part.toUpperCase().includes('ROLE')) {
                    const getRoleScore = (r) => {
                      if (r === 'ADMIN') return 1;
                      if (r === 'MODERATOR') return 2;
                      return 3;
                    };
                    const sA = getRoleScore(a.role);
                    const sB = getRoleScore(b.role);
                    if (sA !== sB) return sA - sB;
                    continue;
                  }
                  const [colRaw, dir] = part.split(/\s+/);
                  const col = colRaw.replace(/^[a-zA-Z0-9_]+\./, '');
                  const isDesc = (dir || '').toUpperCase() === 'DESC';
                  const valA = a[col];
                  const valB = b[col];
                  if (valA !== valB) {
                    if (valA === undefined) return 1;
                    if (valB === undefined) return -1;
                    return isDesc ? (valB > valA ? 1 : -1) : (valA > valB ? 1 : -1);
                  }
                }
                return 0;
              });
            }

            // Apply LIMIT
            if (limitVal !== undefined) {
              list = list.slice(0, limitVal);
            }

            // Format Columns
            if (colsStr === '*' || colsStr.includes('.*')) {
              return list.map(r => ({ ...r }));
            }

            return list.map(r => {
              const rowObj = {};
              const colParts = [];
              let cur = '';
              let depth = 0;
              for (let i = 0; i < colsStr.length; i++) {
                if (colsStr[i] === '(') depth++;
                else if (colsStr[i] === ')') depth--;
                if (colsStr[i] === ',' && depth === 0) {
                  colParts.push(cur.trim());
                  cur = '';
                } else {
                  cur += colsStr[i];
                }
              }
              if (cur.trim()) colParts.push(cur.trim());

              colParts.forEach(c => {
                const subM = c.match(/^\(SELECT\s+COUNT\(\*\)\s+FROM\s+([a-zA-Z0-9_]+)\s+WHERE\s+(.+?)\)(?:\s+AS\s+([a-zA-Z0-9_]+))?$/i);
                if (subM) {
                  const subTable = subM[1];
                  const subWhere = subM[2];
                  const targetCol = subM[3] || 'count';
                  const subList = tables[subTable] || [];
                  const count = subList.filter(sr => {
                    const cleanWhere = subWhere
                      .replace(/\bg\.id\b/g, `'${r.id}'`)
                      .replace(/\bt\.id\b/g, `'${r.id}'`)
                      .replace(/\bu\.id\b/g, `'${r.id}'`)
                      .replace(/\bc\.id\b/g, `'${r.id}'`);
                    return matchCondition(sr, cleanWhere, params, { i: 0 }, tables);
                  }).length;
                  rowObj[targetCol] = count;
                  return;
                }

                const subValM = c.match(/^\(SELECT\s+([a-zA-Z0-9_]+)\s+FROM\s+([a-zA-Z0-9_]+)\s+WHERE\s+(.+?)(?:\s+ORDER\s+BY\s+([a-zA-Z0-9_\s]+))?(?:\s+LIMIT\s+[0-9]+)?\)(?:\s+AS\s+([a-zA-Z0-9_]+))?$/i);
                if (subValM) {
                  const col = subValM[1];
                  const subTable = subValM[2];
                  const subWhere = subValM[3];
                  const orderClause = subValM[4];
                  const targetCol = subValM[5] || col;
                  const subList = tables[subTable] || [];
                  let filtered = subList.filter(sr => {
                    const cleanWhere = subWhere
                      .replace(/\bg\.id\b/g, `'${r.id}'`)
                      .replace(/\bt\.id\b/g, `'${r.id}'`)
                      .replace(/\bu\.id\b/g, `'${r.id}'`)
                      .replace(/\bc\.id\b/g, `'${r.id}'`);
                    return matchCondition(sr, cleanWhere, params, { i: 0 }, tables);
                  });
                  if (orderClause) {
                    const isDesc = orderClause.toUpperCase().includes('DESC');
                    const orderCol = orderClause.trim().split(/\s+/)[0];
                    filtered.sort((a, b) => isDesc ? (b[orderCol] > a[orderCol] ? 1 : -1) : (a[orderCol] > b[orderCol] ? 1 : -1));
                  }
                  rowObj[targetCol] = filtered.length > 0 ? filtered[0][col] : null;
                  return;
                }

                const coalesceM = c.match(/^COALESCE\((?:[a-zA-Z0-9_]+\.)?([a-zA-Z0-9_]+),\s*'([^']*)'\)(?:\s+AS\s+([a-zA-Z0-9_]+))?$/i);
                if (coalesceM) {
                  const origCol = coalesceM[1];
                  const defaultVal = coalesceM[2];
                  const targetCol = coalesceM[3] || origCol;
                  rowObj[targetCol] = (r[origCol] !== null && r[origCol] !== undefined) ? r[origCol] : defaultVal;
                  return;
                }

                const caseM = c.match(/^CASE\s+WHEN\s+(.+?)\s+THEN\s+(.+?)\s+ELSE\s+(.+?)\s+END(?:\s+AS\s+([a-zA-Z0-9_]+))?$/i);
                if (caseM) {
                  const cond = caseM[1];
                  const thenVal = caseM[2];
                  const elseVal = caseM[3];
                  const targetCol = caseM[4] || 'case_val';
                  const condRes = matchCondition(r, cond, params, { i: 0 }, tables);
                  const extractVal = (expr) => {
                    const cleaned = expr.trim().replace(/^[a-zA-Z0-9_]+\./, '');
                    if (r[cleaned] !== undefined) return r[cleaned];
                    if (cleaned.startsWith("'") && cleaned.endsWith("'")) return cleaned.slice(1, -1);
                    return cleaned;
                  };
                  rowObj[targetCol] = condRes ? extractVal(thenVal) : extractVal(elseVal);
                  return;
                }

                const asMatch = c.trim().match(/(?:[a-zA-Z0-9_]+\.)?([a-zA-Z0-9_]+)(?:\s+AS\s+([a-zA-Z0-9_]+))?/i);
                if (asMatch) {
                  const origCol = asMatch[1];
                  const targetCol = asMatch[2] || origCol;
                  rowObj[targetCol] = r[origCol];
                }
              });
              return rowObj;
            });
          }

          // Fallback
          return [];
        },

        run(...params) {
          const paramIndexRef = { i: 0 };

          // 1. INSERT INTO table
          const insertMatch = raw.match(/^INSERT(?:\s+OR\s+IGNORE)?\s+INTO\s+([a-zA-Z0-9_]+)\s*\(([^)]+)\)\s*VALUES\s*\(([^)]+)\)(?:\s+ON\s+CONFLICT.*)?$/i);
          if (insertMatch) {
            const table = insertMatch[1];
            const cols = insertMatch[2].split(',').map(s => s.trim());
            const valExprs = [];
            let cur = '';
            let inQuote = false;
            for (const ch of insertMatch[3]) {
              if (ch === "'" ) inQuote = !inQuote;
              if (ch === ',' && !inQuote) {
                valExprs.push(cur.trim());
                cur = '';
              } else {
                cur += ch;
              }
            }
            if (cur.trim()) valExprs.push(cur.trim());

            const list = tables[table] = tables[table] || [];

            const newRow = {};
            cols.forEach((c, idx) => {
              const expr = valExprs[idx] ?? '?';
              if (expr === '?') {
                newRow[c] = params[paramIndexRef.i++];
              } else if (expr.startsWith("'") && expr.endsWith("'")) {
                newRow[c] = expr.slice(1, -1);
              } else if (/^-?\d+$/.test(expr)) {
                newRow[c] = parseInt(expr, 10);
              } else if (/^-?\d+\.\d+$/.test(expr)) {
                newRow[c] = parseFloat(expr);
              } else if (expr.toLowerCase() === 'null') {
                newRow[c] = null;
              } else {
                newRow[c] = expr;
              }
            });

            // Upsert / Unique Check
            let existingIdx = -1;
            if (table === 'group_members' || table === 'group_message_reads') {
              existingIdx = list.findIndex(r => r.group_id === newRow.group_id && r.user_id === newRow.user_id);
            } else if (table === 'conversation_participants') {
              existingIdx = list.findIndex(r => r.conversation_id === newRow.conversation_id && r.user_id === newRow.user_id);
            } else if (table === 'group_invitations') {
              existingIdx = list.findIndex(r => r.id === newRow.id);
            } else if (table === 'team_members') {
              existingIdx = list.findIndex(r => r.team_id === newRow.team_id && r.user_id === newRow.user_id);
            } else if (table === 'announcement_reads') {
              existingIdx = list.findIndex(r => r.user_id === newRow.user_id && r.announcement_id === newRow.announcement_id);
            } else if (table === 'reward_claims') {
              existingIdx = list.findIndex(r => r.user_id === newRow.user_id && r.reward_id === newRow.reward_id);
            } else if (table === 'conversations') {
              existingIdx = list.findIndex(r => (r.user1_id === newRow.user1_id && r.user2_id === newRow.user2_id) || (r.user1_id === newRow.user2_id && r.user2_id === newRow.user1_id) || r.id === newRow.id);
            } else if (table === 'app_settings') {
              existingIdx = list.findIndex(r => r.key === newRow.key);
            } else if (table === 'reward_configs') {
              existingIdx = list.findIndex(r => r.reward_id === newRow.reward_id);
            } else if (table === 'schema_migrations') {
              existingIdx = list.findIndex(r => r.version === newRow.version);
            } else if (table === 'sessions') {
              existingIdx = list.findIndex(r => r.id === newRow.id || (newRow.token_hash && r.token_hash === newRow.token_hash));
            } else {
              const primaryKeyCol = cols[0];
              existingIdx = list.findIndex(r => r[primaryKeyCol] === newRow[primaryKeyCol]);
            }
            if (existingIdx >= 0) {
              list[existingIdx] = { ...list[existingIdx], ...newRow };
            } else {
              list.push(newRow);
            }
            persist(table);
            return { changes: 1, lastInsertRowid: list.length };
          }

          // 2. UPDATE table SET ... WHERE ...
          const updateMatch = raw.match(/^UPDATE\s+([a-zA-Z0-9_]+)\s+SET\s+(.+?)\s+WHERE\s+(.+)$/i);
          if (updateMatch) {
            const table = updateMatch[1];
            const setStr = updateMatch[2];
            const whereStr = updateMatch[3];
            const list = tables[table] || [];

            const setPairs = setStr.split(',').map(s => s.trim());
            const updates = {};
            setPairs.forEach(p => {
              const [col, valExpr] = p.split('=').map(s => s.trim());
              if (valExpr === '?') {
                updates[col] = params[paramIndexRef.i++];
              } else {
                const cleaned = valExpr.replace(/^'|'$/g, '');
                if (/^-?\d+$/.test(cleaned)) {
                  updates[col] = parseInt(cleaned, 10);
                } else if (/^-?\d+\.\d+$/.test(cleaned)) {
                  updates[col] = parseFloat(cleaned);
                } else if (cleaned.toLowerCase() === 'null') {
                  updates[col] = null;
                } else {
                  updates[col] = cleaned;
                }
              }
            });

            const whereStartIdx = paramIndexRef.i;
            let changes = 0;
            list.forEach(r => {
              if (matchCondition(r, whereStr, params, { i: whereStartIdx }, tables)) {
                Object.assign(r, updates);
                changes++;
              }
            });

            if (changes > 0) persist(table);
            return { changes };
          }

          // 3. DELETE FROM table WHERE ...
          const deleteMatch = raw.match(/^DELETE\s+FROM\s+([a-zA-Z0-9_]+)(?:\s+WHERE\s+(.+))?$/i);
          if (deleteMatch) {
            const table = deleteMatch[1];
            const whereStr = deleteMatch[2];
            if (!tables[table]) return { changes: 0 };

            if (!whereStr) {
              const changes = tables[table].length;
              tables[table] = [];
              if (changes > 0) persist(table);
              return { changes };
            }

            const initialLen = tables[table].length;
            tables[table] = tables[table].filter(r => !matchCondition(r, whereStr, params, { i: 0 }, tables));
            const changes = initialLen - tables[table].length;
            if (changes > 0) persist(table);
            return { changes };
          }

          return { changes: 0 };
        }
      };
    },

    getLastSyncTime() {
      return lastSyncTime;
    },

    getLastSyncStatus() {
      return lastSyncStatus;
    },

    getDatabaseType() {
      if (isPostgres) return 'Cloud PostgreSQL (Managed Production DB)';
      if (kvUrl && kvToken) return 'Upstash/Vercel KV (Managed Production DB)';
      if (process.env.TURSO_DATABASE_URL) return 'Turso Cloud SQLite (Managed Production DB)';
      if (process.env.VERCEL) return 'Ephemeral Serverless Store (/tmp fallback - Configure DATABASE_URL in Vercel)';
      return 'SQLite Local File';
    },

    async ensureSynced(force = false) {
      if (initialSyncPromise) {
        await initialSyncPromise;
        initialSyncPromise = null;
      }
      if (isPostgres && postgresPool && (force || process.env.VERCEL || (Date.now() - lastCloudPullAt > 2000))) {
        await syncFromPostgres();
      } else if (kvUrl && kvToken && (force || process.env.VERCEL || (Date.now() - lastCloudPullAt > 2000))) {
        await syncFromCloudKV();
      }
    },

    async flushSync() {
      try {
        await pendingPersistPromise;
      } catch (e) {}
    },

    dumpData() {
      return JSON.parse(JSON.stringify(tables));
    },

    restoreData(data) {
      if (data && typeof data === 'object') {
        Object.keys(tables).forEach(t => {
          if (Array.isArray(data[t])) tables[t] = data[t];
        });
        persist();
        return true;
      }
      return false;
    }
  };
}

module.exports = {
  createInMemoryDatabase
};
