import { Hono } from "hono";

const app = new Hono<{ Bindings: Env }>();

const TRIP_TIMEOUT_MS = 30_000;

app.get("/api/health", (c) => {
  return c.json({ status: "ok" });
});

app.post("/api/positions", async (c) => {
  if (!c.env.GPS_API_KEY || c.req.header("X-API-Key") !== c.env.GPS_API_KEY) {
    return c.json({ error: "Unauthorized" }, 401);
  }

  let body: Record<string, unknown>;

  try {
    const data: unknown = await c.req.json();

    if (!data || typeof data !== "object" || Array.isArray(data)) {
      return c.json({ error: "Invalid JSON" }, 400);
    }

    body = data as Record<string, unknown>;
  } catch {
    return c.json({ error: "Invalid JSON" }, 400);
  }

  const { sessionId } = body;

  if (typeof sessionId !== "string" || !/^[a-f0-9]{32}$/.test(sessionId)) {
    return c.json({ error: "Invalid session ID" }, 400);
  }

  // Support for both single positions and batches
  const positions = body.positions === undefined ? [body] : body.positions;

  if (
    !Array.isArray(positions) ||
    positions.length === 0 ||
    positions.length > 25
  ) {
    return c.json({ error: "Invalid batch size" }, 400);
  }

  const validOptional = (value: unknown) =>
    value === undefined ||
    (typeof value === "number" && Number.isFinite(value));

  for (const position of positions) {
    if (!position || typeof position !== "object" || Array.isArray(position)) {
      return c.json({ error: "Invalid position" }, 400);
    }

    const {
      latitude,
      longitude,
      speed,
      altitude,
      satellites,
      recordedAt,
      hdop,
      course,
    } = position;
    if (
      !validOptional(recordedAt) ||
      !validOptional(hdop) ||
      !validOptional(course) ||
      (typeof recordedAt === "number" &&
        (!Number.isSafeInteger(recordedAt) || recordedAt <= 0)) ||
      (typeof hdop === "number" && hdop <= 0) ||
      (typeof course === "number" && (course < 0 || course >= 360)) ||
      typeof latitude !== "number" ||
      !Number.isFinite(latitude) ||
      latitude < -90 ||
      latitude > 90 ||
      typeof longitude !== "number" ||
      !Number.isFinite(longitude) ||
      longitude < -180 ||
      longitude > 180 ||
      !validOptional(speed) ||
      !validOptional(altitude) ||
      !validOptional(satellites) ||
      (typeof speed === "number" && speed < 0) ||
      (typeof satellites === "number" &&
        (!Number.isInteger(satellites) || satellites < 0))
    ) {
      return c.json({ error: "Invalid position" }, 400);
    }
  }

  const now = new Date().toISOString();

  const statements = [
    c.env.DB.prepare(
      `
      INSERT INTO trips (session_id, started_at, ended_at)
      VALUES (?, ?, ?)
      ON CONFLICT(session_id) DO NOTHING
    `,
    ).bind(sessionId, now, now),

    ...positions.map((position) =>
      c.env.DB.prepare(
        `
    INSERT INTO positions (
      trip_id,
      latitude,
      longitude,
      speed,
      altitude,
      satellites,
      created_at,
      recorded_at,
      hdop,
      course
    )
    SELECT id, ?, ?, ?, ?, ?, ?, ?, ?, ?
    FROM trips
    WHERE session_id = ?
    ON CONFLICT(trip_id, recorded_at) DO NOTHING
  `,
      ).bind(
        position.latitude,
        position.longitude,
        position.speed ?? null,
        position.altitude ?? null,
        position.satellites ?? null,
        now,
        position.recordedAt ?? null,
        position.hdop ?? null,
        position.course ?? null,
        sessionId,
      ),
    ),

    c.env.DB.prepare(
      `
      UPDATE trips
      SET ended_at = MAX(ended_at, ?)
      WHERE session_id = ?
    `,
    ).bind(now, sessionId),

    c.env.DB.prepare(
      `
      SELECT id
      FROM trips
      WHERE session_id = ?
    `,
    ).bind(sessionId),
  ];

  const results = await c.env.DB.batch<{ id: number }>(statements);

  const tripResult = results[0];
  const tripLookup = results[results.length - 1];

  return c.json(
    {
      success: true,
      tripId: tripLookup.results[0].id,
      newTrip: tripResult.meta.changes > 0,
      received: positions.length,
    },
    201,
  );
});

app.get("/api/trips", async (c) => {
  const result = await c.env.DB.prepare(
    `
    SELECT
      t.id,
      t.started_at,
      t.ended_at,
      COUNT(p.id) AS position_count
    FROM trips t
    LEFT JOIN positions p ON p.trip_id = t.id
    GROUP BY t.id
    ORDER BY t.id DESC
    LIMIT 100
  `,
  ).all();

  return c.json(result.results);
});

app.get("/api/trips/:id/positions", async (c) => {
  const tripId = Number(c.req.param("id"));

  if (!Number.isInteger(tripId) || tripId < 1) {
    return c.json({ error: "Invalid trip ID" }, 400);
  }

  const result = await c.env.DB.prepare(
    `
    SELECT *
    FROM positions
    WHERE trip_id = ?
    ORDER BY id ASC
    LIMIT 10000
  `,
  )
    .bind(tripId)
    .all();

  return c.json(result.results);
});

export default app;
