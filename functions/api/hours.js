// Archivo: functions/api/hours.js
export async function onRequestGet(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const userId = url.searchParams.get("userId");
  const month = url.searchParams.get("month"); // Ej: "2026-12"

  if (!userId) {
    return Response.json({ entries: {} }, { status: 400 });
  }

  let stmt;
  if (month) {
    stmt = env.DB.prepare(
      "SELECT entry_date, hours, rate, pay_rate_label, note, updated_at FROM work_entries WHERE user_id = ? AND entry_date LIKE ?"
    ).bind(userId, `${month}%`);
  } else {
    stmt = env.DB.prepare(
      "SELECT entry_date, hours, rate, pay_rate_label, note, updated_at FROM work_entries WHERE user_id = ?"
    ).bind(userId);
  }

  const { results } = await stmt.all();
  const entries = {};
  for (const row of results || []) {
    entries[row.entry_date] = {
      date: row.entry_date,
      hours: row.hours,
      rate: row.rate,
      payRateLabel: row.pay_rate_label,
      note: row.note,
      updatedAt: row.updated_at
    };
  }

  return Response.json({ entries });
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const body = await request.json();
  const { userId, entry } = body || {};

  if (!userId || !entry?.date) {
    return Response.json({ ok: false, error: "Datos incompletos" }, { status: 400 });
  }

  await env.DB.prepare(`
    INSERT INTO work_entries (user_id, entry_date, hours, rate, pay_rate_label, note, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id, entry_date) DO UPDATE SET
      hours = excluded.hours,
      rate = excluded.rate,
      pay_rate_label = excluded.pay_rate_label,
      note = excluded.note,
      updated_at = excluded.updated_at
  `)
    .bind(
      userId,
      entry.date,
      Number(entry.hours) || 0,
      Number(entry.rate) || 0,
      entry.payRateLabel || "100%",
      (entry.note || "").trim(),
      entry.updatedAt || new Date().toISOString()
    )
    .run();

  return Response.json({ ok: true, entry });
}
