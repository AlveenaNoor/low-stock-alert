/* eslint-env node */
// A small in-memory stand-in for the Prisma calls the tests exercise
// (LowStockAlert, SentAlert, Session and Settings). Like Postgres, each call runs as one atomic
// step: nothing else can run between a call's WHERE check and its write.
// Like Prisma, calls are lazy and only run when awaited or passed to
// $transaction, so a failed transaction writes nothing.

let nextId = 0;

const isOperatorObject = (value) =>
  value !== null &&
  typeof value === "object" &&
  !(value instanceof Date) &&
  !Array.isArray(value);

const toComparable = (value) =>
  value instanceof Date ? value.getTime() : value;

function matchesValue(actual, condition) {
  if (!isOperatorObject(condition)) {
    return toComparable(actual) === toComparable(condition);
  }
  return Object.entries(condition).every(([op, expected]) => {
    const a = toComparable(actual);
    const e = toComparable(expected);
    switch (op) {
      case "equals":
        return a === e;
      case "in":
        return expected.map(toComparable).includes(a);
      case "lt":
        return a !== null && a !== undefined && a < e;
      case "lte":
        return a !== null && a !== undefined && a <= e;
      case "gt":
        return a !== null && a !== undefined && a > e;
      case "gte":
        return a !== null && a !== undefined && a >= e;
      case "startsWith":
        return typeof a === "string" && a.startsWith(e);
      default:
        throw new Error(`fake-db: unsupported operator ${op}`);
    }
  });
}

function matches(row, where = {}) {
  return Object.entries(where).every(([key, condition]) => {
    if (key === "OR") return condition.some((w) => matches(row, w));
    if (key === "AND") return condition.every((w) => matches(row, w));
    if (key === "shop_inventoryItemId") {
      return (
        row.shop === condition.shop &&
        row.inventoryItemId === condition.inventoryItemId
      );
    }
    return matchesValue(row[key], condition);
  });
}

function applyData(row, data) {
  for (const [key, value] of Object.entries(data)) {
    if (isOperatorObject(value) && "increment" in value) {
      row[key] += value.increment;
    } else {
      row[key] = value;
    }
  }
}

const uniqueError = () =>
  Object.assign(new Error("Unique constraint failed"), { code: "P2002" });

const copy = (row) => (row ? structuredClone(row) : null);

export function createFakeDb() {
  const tables = { lowStockAlert: [], sentAlert: [], session: [], settings: [] };
  const faults = { failNextTransaction: false };

  // Prisma-style lazy call: runs once, on first await or in $transaction.
  const lazy = (fn) => {
    let promise;
    const run = () => (promise ??= Promise.resolve().then(fn));
    return { run, then: (ok, fail) => run().then(ok, fail) };
  };

  const model = (name, { unique, defaults }) => ({
    create: ({ data }) =>
      lazy(() => {
        const row = { id: `fake_${++nextId}`, ...defaults(), ...data };
        if (tables[name].some((r) => unique(r, row))) throw uniqueError();
        tables[name].push(row);
        return copy(row);
      }),
    createMany: ({ data, skipDuplicates }) =>
      lazy(() => {
        let count = 0;
        for (const item of data) {
          const row = { id: `fake_${++nextId}`, ...defaults(), ...item };
          if (tables[name].some((r) => unique(r, row))) {
            if (skipDuplicates) continue;
            throw uniqueError();
          }
          tables[name].push(row);
          count++;
        }
        return { count };
      }),
    findUnique: ({ where }) =>
      lazy(() => copy(tables[name].find((r) => matches(r, where)))),
    findMany: ({ where } = {}) =>
      lazy(() => tables[name].filter((r) => matches(r, where)).map(copy)),
    count: ({ where } = {}) =>
      lazy(() => tables[name].filter((r) => matches(r, where)).length),
    update: ({ where, data }) =>
      lazy(() => {
        const row = tables[name].find((r) => matches(r, where));
        if (!row) throw Object.assign(new Error("Not found"), { code: "P2025" });
        applyData(row, data);
        return copy(row);
      }),
    updateMany: ({ where, data }) =>
      lazy(() => {
        const rows = tables[name].filter((r) => matches(r, where));
        rows.forEach((row) => applyData(row, data));
        return { count: rows.length };
      }),
    deleteMany: ({ where } = {}) =>
      lazy(() => {
        const before = tables[name].length;
        tables[name] = tables[name].filter((r) => !matches(r, where));
        return { count: before - tables[name].length };
      }),
  });

  return {
    faults,
    lowStockAlert: model("lowStockAlert", {
      unique: (a, b) =>
        a.shop === b.shop && a.inventoryItemId === b.inventoryItemId,
      defaults: () => ({
        alertedAt: new Date(),
        status: "PENDING",
        attempts: 0,
        lastAttemptAt: null,
        sentAt: null,
        resendId: null,
        lastError: null,
        emailPayload: null,
      }),
    }),
    sentAlert: model("sentAlert", {
      unique: (a, b) => a.resendId !== null && a.resendId === b.resendId,
      defaults: () => ({ resendId: null, sentAt: new Date() }),
    }),
    session: model("session", {
      unique: (a, b) => a.id === b.id,
      defaults: () => ({ isOnline: false, scope: null, expires: null }),
    }),
    settings: model("settings", {
      unique: (a, b) => a.shop === b.shop,
      defaults: () => ({ threshold: null, email: null }),
    }),
    $transaction: async (calls) => {
      if (faults.failNextTransaction) {
        faults.failNextTransaction = false;
        throw new Error("fake-db: transaction failed");
      }
      const results = [];
      for (const call of calls) results.push(await call.run());
      return results;
    },
  };
}
