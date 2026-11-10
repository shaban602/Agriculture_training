
const express = require("express");
const cors = require("cors");
const { rateLimit } = require("express-rate-limit");
const pool = require("./config/db");
const sendSMS = require("./server/sendSMS");
const {
  createSessionToken,
  hashPassword,
  parseSessionToken,
  requireAuth,
  requireRole,
  sessionCookie,
  verifyPassword,
} = require("./lib/auth");

const app = express();
const configuredOrigins = (process.env.CORS_ORIGINS || process.env.APP_ORIGIN || "http://localhost:5173,http://127.0.0.1:5173")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);
const vercelOrigins = ["VERCEL_URL", "VERCEL_PROJECT_PRODUCTION_URL"]
  .map((name) => process.env[name])
  .filter(Boolean)
  .map((host) => `https://${host.replace(/^https?:\/\//, "").replace(/\/$/, "")}`);
const allowedOrigins = new Set([...configuredOrigins, ...vercelOrigins]);

if (process.env.NODE_ENV === "production") app.set("trust proxy", 1);
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { message: "Too many sign-in attempts. Try again later." },
});
const noticeSendLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 5,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { message: "Too many meeting notices sent. Try again later." },
});

app.use(cors({
  origin(origin, callback) {
    if (!origin || allowedOrigins.has(origin)) return callback(null, true);
    return callback(new Error("Origin is not allowed."));
  },
  credentials: true,
}));
app.use(express.json({ limit: "1mb" }));
app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  if (process.env.NODE_ENV === "production") {
    res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }

  if (
    req.path.startsWith("/api/") &&
    ["POST", "PUT", "PATCH", "DELETE"].includes(req.method) &&
    !allowedOrigins.has(req.get("origin"))
  ) {
    return res.status(403).json({ message: "Request origin is not allowed." });
  }

  next();
});

// --------------------------------------------------
// BASIC ROUTES
// --------------------------------------------------

app.get("/", (req, res) => {
  res.json({
    message: "Atlantis Life Agriculture Training System Backend is running!",
  });
});

app.get("/api/health", (req, res) => {
  res.json({
    status: "success",
    message: "Backend API is working correctly",
  });
});

app.post("/api/auth/login", loginLimiter, async (req, res) => {
  const username = typeof req.body.username === "string" ? req.body.username.trim() : "";
  const password = typeof req.body.password === "string" ? req.body.password : "";
  const expectedRole = req.body.expectedRole;

  if (!username || !password || username.length > 80 || password.length > 1024) {
    return res.status(400).json({ message: "Enter a valid username and password." });
  }
  if (
    expectedRole !== undefined &&
    !["admin", "trainer", "partner"].includes(expectedRole)
  ) {
    return res.status(400).json({ message: "Choose a valid account type." });
  }

  try {
    const [users] = await pool.execute(
      "SELECT user_id, username, password_hash, role FROM `Users` WHERE username = ? AND is_active = 1 LIMIT 1",
      [username]
    );
    const user = users[0];

    if (!user || !(await verifyPassword(password, user.password_hash))) {
      return res.status(401).json({ message: "Invalid username or password." });
    }
    if (expectedRole && user.role !== expectedRole) {
      return res.status(403).json({
        message: `This account is registered as ${user.role}. Choose the matching workspace.`,
      });
    }

    res.setHeader("Set-Cookie", sessionCookie(createSessionToken(user)));
    res.setHeader("Cache-Control", "no-store");
    res.json({
      user: { id: user.user_id, username: user.username, role: user.role },
    });
  } catch (error) {
    console.error("Login error:", error.message);
    res.status(500).json({ message: "Unable to sign in right now." });
  }
});

app.post("/api/auth/logout", (req, res) => {
  res.setHeader("Set-Cookie", sessionCookie("", 0));
  res.status(204).end();
});

app.get("/api/auth/me", requireAuth, (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.json({
    user: { id: req.user.id, username: req.user.username, role: req.user.role },
  });
});

app.get(
  ["/api/user-accounts", "/api/trainer-accounts"],
  requireAuth,
  requireRole("admin"),
  async (req, res) => {
  try {
    const [accounts] = await pool.execute(
      "SELECT user_id, username, role, is_active, created_at FROM `Users` WHERE role IN ('trainer', 'partner') ORDER BY created_at DESC"
    );
    res.setHeader("Cache-Control", "no-store");
    res.json(accounts);
  } catch (error) {
    console.error("Fetch user accounts error:", error.message);
    res.status(500).json({ message: "Failed to fetch user accounts." });
  }
  }
);

app.post(
  ["/api/user-accounts", "/api/trainer-accounts"],
  requireAuth,
  requireRole("admin"),
  async (req, res) => {
  const body = req.body && typeof req.body === "object" ? req.body : {};
  const username = typeof body.username === "string" ? body.username.trim() : "";
  const password = typeof body.password === "string" ? body.password : "";
  const role = body.role === undefined ? "trainer" : body.role;

  if (!/^[a-zA-Z0-9._-]{3,80}$/.test(username)) {
    return res.status(400).json({
      message: "Username must be 3-80 characters and use letters, numbers, dots, underscores, or hyphens.",
    });
  }
  if (!["trainer", "partner"].includes(role)) {
    return res.status(400).json({ message: "Account role must be trainer or partner." });
  }
  if (password.length < 12 || password.length > 1024) {
    return res.status(400).json({ message: "Password must be 12-1024 characters." });
  }

  try {
    const passwordHash = await hashPassword(password);
    const [result] = await pool.execute(
      "INSERT INTO `Users` (username, password_hash, role) VALUES (?, ?, ?)",
      [username, passwordHash, role]
    );
    const roleLabel = role === "partner" ? "Agrovet partner" : "Trainer";
    res.status(201).json({
      message: `${roleLabel} account created successfully.`,
      account: { id: result.insertId, username, role },
    });
  } catch (error) {
    if (error.code === "ER_DUP_ENTRY") {
      return res.status(409).json({ message: "That username already exists." });
    }

    console.error("Create user account error:", error.message);
    res.status(500).json({ message: "Unable to create the account." });
  }
  }
);

app.get(
  "/api/meeting-notices",
  requireAuth,
  requireRole("admin", "trainer"),
  async (req, res) => {
    try {
      const [notices] = await pool.execute(
        `SELECT n.notice_id, n.event_id, n.message, n.status, n.created_at, n.sent_at,
          e.event_name, e.event_date, e.event_location, u.username AS created_by,
          COUNT(r.farmers_id) AS recipient_count,
          SUM(CASE WHEN r.delivery_status = 'sent' THEN 1 ELSE 0 END) AS sent_count,
          SUM(CASE WHEN r.delivery_status = 'failed' THEN 1 ELSE 0 END) AS failed_count
        FROM \`Meeting_Notices\` n
        JOIN \`Events\` e ON e.event_id = n.event_id
        JOIN \`Users\` u ON u.user_id = n.created_by
        LEFT JOIN \`Meeting_Notice_Recipients\` r ON r.notice_id = n.notice_id
        GROUP BY n.notice_id, n.event_id, n.message, n.status, n.created_at,
          n.sent_at, e.event_name, e.event_date, e.event_location, u.username
        ORDER BY n.created_at DESC, n.notice_id DESC`
      );
      res.setHeader("Cache-Control", "no-store");
      const smsConfiguration = sendSMS.configuration();
      res.json({
        smsConfigured: smsConfiguration.configured,
        smsSetupMessage: smsConfiguration.message,
        notices,
      });
    } catch (error) {
      console.error("Fetch meeting notices error:", error.message);
      if (error.code === "ER_NO_SUCH_TABLE") {
        return res.status(503).json({
          message: "Meeting notices are not set up yet. Apply the 20261105_add_meeting_notices.sql migration.",
        });
      }
      res.status(500).json({ message: "Failed to fetch meeting notices." });
    }
  }
);

app.post(
  "/api/meeting-notices",
  requireAuth,
  requireRole("admin", "trainer"),
  async (req, res) => {
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const eventId = Number(body.event_id);
    const farmerIds = Array.isArray(body.farmer_ids) ? [...new Set(body.farmer_ids)] : [];
    const message = typeof body.message === "string" ? body.message.trim() : "";

    if (!Number.isInteger(eventId) || eventId <= 0) {
      return res.status(400).json({ message: "Select a valid training event." });
    }
    if (
      farmerIds.length === 0 ||
      farmerIds.length > 50 ||
      farmerIds.some((id) => !Number.isInteger(Number(id)) || Number(id) <= 0)
    ) {
      return res.status(400).json({ message: "Select between 1 and 50 valid farmers." });
    }
    if (!message || message.length > 500) {
      return res.status(400).json({ message: "The notice message must be 1-500 characters." });
    }

    let connection;
    try {
      connection = await pool.getConnection();
      await connection.beginTransaction();

      const [events] = await connection.execute(
        "SELECT event_id FROM `Events` WHERE event_id = ? LIMIT 1",
        [eventId]
      );
      if (events.length === 0) {
        await connection.rollback();
        return res.status(404).json({ message: "The selected training event was not found." });
      }

      const placeholders = farmerIds.map(() => "?").join(", ");
      const [farmers] = await connection.query(
        `SELECT farmers_id FROM \`Farmers\` WHERE farmers_id IN (${placeholders})`,
        farmerIds.map(Number)
      );
      if (farmers.length !== farmerIds.length) {
        await connection.rollback();
        return res.status(400).json({ message: "One or more selected farmers were not found." });
      }

      const [noticeResult] = await connection.execute(
        "INSERT INTO `Meeting_Notices` (event_id, created_by, message) VALUES (?, ?, ?)",
        [eventId, req.user.id, message]
      );
      const recipients = farmers.map((farmer) => [noticeResult.insertId, farmer.farmers_id]);
      await connection.query(
        "INSERT INTO `Meeting_Notice_Recipients` (notice_id, farmers_id) VALUES ?",
        [recipients]
      );
      await connection.commit();
      res.status(201).json({
        message: "Meeting notice saved as a draft.",
        notice_id: noticeResult.insertId,
      });
    } catch (error) {
      if (connection) await connection.rollback();
      console.error("Create meeting notice error:", error.message);
      if (error.code === "ER_NO_SUCH_TABLE") {
        return res.status(503).json({
          message: "Meeting notices are not set up yet. Apply the 20261105_add_meeting_notices.sql migration.",
        });
      }
      res.status(500).json({ message: "Unable to save the meeting notice." });
    } finally {
      if (connection) connection.release();
    }
  }
);

app.post(
  "/api/meeting-notices/:notice_id/send",
  requireAuth,
  requireRole("admin", "trainer"),
  noticeSendLimiter,
  async (req, res) => {
    const smsConfiguration = sendSMS.configuration();
    if (!smsConfiguration.configured) {
      return res.status(503).json({
        message: smsConfiguration.message,
      });
    }

    const noticeId = Number(req.params.notice_id);
    if (!Number.isInteger(noticeId) || noticeId <= 0) {
      return res.status(400).json({ message: "Invalid meeting notice." });
    }

    let connection;
    let notice;
    let recipients;

    try {
      connection = await pool.getConnection();
      await connection.beginTransaction();
      const [notices] = await connection.execute(
        "SELECT notice_id, event_id, message, status FROM `Meeting_Notices` WHERE notice_id = ? FOR UPDATE",
        [noticeId]
      );
      notice = notices[0];
      if (!notice) {
        await connection.rollback();
        return res.status(404).json({ message: "Meeting notice not found." });
      }
      if (!["draft", "partial", "failed"].includes(notice.status)) {
        await connection.rollback();
        return res.status(409).json({ message: "This meeting notice cannot be sent in its current state." });
      }

      const [pendingRecipients] = await connection.execute(
        `SELECT r.farmers_id, f.full_name, f.farmers_contact,
          e.event_name, e.event_date, e.event_location
        FROM \`Meeting_Notice_Recipients\` r
        JOIN \`Farmers\` f ON f.farmers_id = r.farmers_id
        JOIN \`Events\` e ON e.event_id = ?
        WHERE r.notice_id = ? AND r.delivery_status IN ('pending', 'failed')`,
        [notice.event_id, noticeId]
      );
      recipients = pendingRecipients;
      if (recipients.length === 0) {
        await connection.rollback();
        return res.status(409).json({ message: "This notice has no recipients waiting for delivery." });
      }

      await connection.execute(
        "UPDATE `Meeting_Notices` SET status = 'sending' WHERE notice_id = ?",
        [noticeId]
      );
      await connection.commit();
    } catch (error) {
      if (connection) await connection.rollback();
      console.error("Prepare meeting notice delivery error:", error.message);
      if (error.code === "ER_NO_SUCH_TABLE") {
        return res.status(503).json({
          message: "Meeting notices are not set up yet. Apply the 20261105_add_meeting_notices.sql migration.",
        });
      }
      return res.status(500).json({ message: "Unable to prepare meeting notice delivery." });
    } finally {
      if (connection) connection.release();
    }

    const deliveryResults = [];
    for (let index = 0; index < recipients.length; index += 5) {
      const batch = recipients.slice(index, index + 5);
      const batchResults = await Promise.all(batch.map(async (recipient) => {
        const phone = typeof recipient.farmers_contact === "string"
          ? recipient.farmers_contact.trim()
          : "";
        const normalizedPhone = sendSMS.normalizePhoneNumber(phone);

        if (!normalizedPhone) {
          return {
            farmers_id: recipient.farmers_id,
            status: "failed",
            error: "Phone number must use international format, for example +254712345678.",
          };
        }

        const eventDate = recipient.event_date
          ? String(recipient.event_date).slice(0, 10)
          : "To be confirmed";
        const location = recipient.event_location || "To be confirmed";
        const text = `Hello ${recipient.full_name || "Farmer"}, ${notice.message} Training: ${recipient.event_name}. Date: ${eventDate}. Location: ${location}.`;

        try {
          const providerMessageId = await sendSMS(normalizedPhone, text);
          return { farmers_id: recipient.farmers_id, status: "sent", providerMessageId };
        } catch (error) {
          const errorMessage = error.name === "AbortError"
            ? "SMS provider request timed out."
            : error.message;
          console.error(`Meeting notice ${noticeId} delivery failed for farmer ${recipient.farmers_id}:`, errorMessage);
          return { farmers_id: recipient.farmers_id, status: "failed", error: errorMessage };
        }
      }));
      deliveryResults.push(...batchResults);
    }

    let resultConnection;
    try {
      resultConnection = await pool.getConnection();
      await resultConnection.beginTransaction();
      for (const result of deliveryResults) {
        await resultConnection.execute(
          `UPDATE \`Meeting_Notice_Recipients\`
          SET delivery_status = ?, provider_message_id = ?, error_message = ?,
            sent_at = CASE WHEN ? = 'sent' THEN CURRENT_TIMESTAMP(6) ELSE NULL END
          WHERE notice_id = ? AND farmers_id = ?`,
          [
            result.status,
            result.providerMessageId || null,
            result.error || null,
            result.status,
            noticeId,
            result.farmers_id,
          ]
        );
      }

      const [counts] = await resultConnection.execute(
        `SELECT COUNT(*) AS recipient_count,
          SUM(CASE WHEN delivery_status = 'sent' THEN 1 ELSE 0 END) AS sent_count,
          SUM(CASE WHEN delivery_status != 'sent' THEN 1 ELSE 0 END) AS failed_count
        FROM \`Meeting_Notice_Recipients\` WHERE notice_id = ?`,
        [noticeId]
      );
      const sentCount = Number(counts[0].sent_count);
      const failedCount = Number(counts[0].failed_count);
      const status = failedCount === 0 ? "sent" : sentCount > 0 ? "partial" : "failed";
      await resultConnection.execute(
        `UPDATE \`Meeting_Notices\` SET status = ?,
          sent_at = CASE WHEN ? = 'sent' THEN CURRENT_TIMESTAMP(6) ELSE NULL END
        WHERE notice_id = ?`,
        [status, status, noticeId]
      );
      await resultConnection.commit();
      res.json({
        message: "SMS delivery attempt completed.",
        status,
        sent_count: sentCount,
        failed_count: failedCount,
      });
    } catch (error) {
      if (resultConnection) await resultConnection.rollback();
      console.error("Save meeting notice delivery results error:", error.message);
      res.status(500).json({
        message: "Delivery was attempted, but its results could not be saved. Check the notice history before retrying.",
      });
    } finally {
      if (resultConnection) resultConnection.release();
    }
  }
);

app.get("/api/test-db", requireAuth, requireRole("admin"), async (req, res) => {
  try {
    const [rows] = await pool.query(
      "SELECT DATABASE() AS database_name, VERSION() AS mysql_version"
    );

    res.json({
      status: "success",
      message: "MySQL connected successfully!",
      database: rows[0].database_name,
      mysqlVersion: rows[0].mysql_version,
    });
  } catch (error) {
    console.error("MySQL connection error:", error.message);
    res.status(500).json({
      status: "error",
      message: "Could not connect to MySQL.",
    });
  }
});

// --------------------------------------------------
// SHARED CRUD ROUTE CREATOR
// Used for tables with one auto-increment primary key.
// --------------------------------------------------

function registerCrudRoutes({
  path,
  table,
  primaryKey,
  columns,
  readRoles = ["admin", "trainer"],
  createRoles = ["admin"],
}) {
  // GET ALL RECORDS
  app.get(path, requireAuth, requireRole(...readRoles), async (req, res) => {
    try {
      const selectedColumns = columns
        .map((column) => `\`${column}\``)
        .join(", ");
      const [rows] = await pool.query(
        `SELECT ${selectedColumns} FROM \`${table}\` ORDER BY created_at DESC, \`${primaryKey}\` DESC`
      );
      res.json(rows);
    } catch (error) {
      console.error(`Fetch ${table} error:`, error.message);
      res.status(500).json({ message: `Failed to fetch ${table}` });
    }
  });

  // GET ONE RECORD
  app.get(`${path}/:${primaryKey}`, requireAuth, requireRole(...readRoles), async (req, res) => {
    try {
      const [rows] = await pool.query(
        `SELECT * FROM \`${table}\` WHERE \`${primaryKey}\` = ?`,
        [req.params[primaryKey]]
      );

      if (rows.length === 0) {
        return res.status(404).json({ message: "Record not found" });
      }

      res.json(rows[0]);
    } catch (error) {
      console.error(`Get ${table} record error:`, error.message);
      res.status(500).json({ message: "Failed to fetch record" });
    }
  });

  // ADD RECORD
  app.post(path, requireAuth, requireRole(...createRoles), async (req, res) => {
    try {
      const submittedColumns = Object.keys(req.body).filter(
        (column) => columns.includes(column) && column !== primaryKey
      );

      if (submittedColumns.length === 0) {
        return res.status(400).json({ message: "No valid fields supplied" });
      }

      const values = submittedColumns.map((column) => req.body[column]);
      const columnSql = submittedColumns
        .map((column) => `\`${column}\``)
        .join(", ");
      const placeholders = submittedColumns.map(() => "?").join(", ");

      const [result] = await pool.query(
        `INSERT INTO \`${table}\` (${columnSql}) VALUES (${placeholders})`,
        values
      );

      res.status(201).json({
        message: "Record added successfully",
        id: result.insertId,
      });
    } catch (error) {
      console.error(`Add ${table} error:`, error.message);

      if (error.code === "ER_DUP_ENTRY") {
        return res.status(409).json({
          message: "That primary key already exists.",
        });
      }

      if (
        error.code === "ER_NO_REFERENCED_ROW_2" ||
        error.code === "ER_ROW_IS_REFERENCED_2"
      ) {
        return res.status(409).json({
          message: "This record conflicts with a related database record.",
        });
      }

      res.status(500).json({
        message: "Failed to add record. Check the supplied fields.",
      });
    }
  });

  // EDIT RECORD
  app.put(`${path}/:${primaryKey}`, requireAuth, requireRole("admin"), async (req, res) => {
    try {
      const submittedColumns = Object.keys(req.body).filter(
        (column) => columns.includes(column) && column !== primaryKey
      );

      if (submittedColumns.length === 0) {
        return res.status(400).json({
          message: "Provide at least one field to update.",
        });
      }

      const assignments = submittedColumns
        .map((column) => `\`${column}\` = ?`)
        .join(", ");

      const values = submittedColumns.map((column) => req.body[column]);
      values.push(req.params[primaryKey]);

      const [result] = await pool.query(
        `UPDATE \`${table}\` SET ${assignments} WHERE \`${primaryKey}\` = ?`,
        values
      );

      if (result.affectedRows === 0) {
        const [existing] = await pool.query(
          `SELECT 1 FROM \`${table}\` WHERE \`${primaryKey}\` = ?`,
          [req.params[primaryKey]]
        );

        if (existing.length === 0) {
          return res.status(404).json({ message: "Record not found" });
        }
      }

      res.json({ message: "Record updated successfully" });
    } catch (error) {
      console.error(`Update ${table} error:`, error.message);
      res.status(500).json({
        message: "Failed to update record. Check related records and field values.",
      });
    }
  });

  // DELETE RECORD
  app.delete(`${path}/:${primaryKey}`, requireAuth, requireRole("admin"), async (req, res) => {
    try {
      const [result] = await pool.query(
        `DELETE FROM \`${table}\` WHERE \`${primaryKey}\` = ?`,
        [req.params[primaryKey]]
      );

      if (result.affectedRows === 0) {
        return res.status(404).json({ message: "Record not found" });
      }

      res.json({ message: "Record deleted successfully" });
    } catch (error) {
      console.error(`Delete ${table} error:`, error.message);

      if (error.code === "ER_ROW_IS_REFERENCED_2") {
        return res.status(409).json({
          message:
            "This record is used by other records. Delete or reassign those related records first.",
        });
      }

      res.status(500).json({ message: "Failed to delete record" });
    }
  });
}

// --------------------------------------------------
// TABLES WITH A SINGLE PRIMARY KEY
// Column names match your existing MySQL database.
// --------------------------------------------------

registerCrudRoutes({
  path: "/api/farmers",
  table: "Farmers",
  primaryKey: "farmers_id",
  createRoles: ["admin", "trainer"],
  columns: [
    "farmers_id",
    "full_name",
    "farmers_email",
    "farmers_contact",
    "farmers_lacation",
    "joined_date",
  ],
});

registerCrudRoutes({
  path: "/api/trainers",
  table: "Trainers",
  primaryKey: "trainer_id",
  columns: [
    "trainer_id",
    "full_name",
    "trainer_email",
    "trainer_contact",
    "trainer_region",
    "hire_date",
  ],
});

registerCrudRoutes({
  path: "/api/events",
  table: "Events",
  primaryKey: "event_id",
  readRoles: ["admin", "trainer", "partner"],
  createRoles: ["admin", "trainer"],
  columns: [
    "event_id",
    "trainer_id",
    "event_name",
    "event_date",
    "event_location",
    "event_topic",
    "maxparticipants",
  ],
});

registerCrudRoutes({
  path: "/api/expenses",
  table: "Expenses",
  primaryKey: "expense_id",
  readRoles: ["admin"],
  createRoles: ["admin"],
  columns: [
    "expense_id",
    "event_id",
    "expense_name",
    "expense_description",
    "expense_date",
    "amount",
  ],
});

registerCrudRoutes({
  path: "/api/training-topics",
  table: "Training_Topics",
  primaryKey: "topic_id",
  columns: ["topic_id", "topic_name", "description"],
});

// --------------------------------------------------
// COMPOSITE-KEY CRUD ROUTES
// Used by Attendance and Product_adoption.
// Both use event_id + farmers_id as their primary key.
// --------------------------------------------------

function registerCompositeCrudRoutes({
  path,
  table,
  primaryKeys,
  columns,
  readRoles = ["admin", "trainer"],
  createRoles = ["admin"],
}) {
  const whereSql = primaryKeys
    .map((key) => `\`${key}\` = ?`)
    .join(" AND ");

  // GET ALL
  app.get(path, requireAuth, requireRole(...readRoles), async (req, res) => {
    try {
      const selectedColumns = columns
        .map((column) => `\`${column}\``)
        .join(", ");
      const [rows] = await pool.query(
        `SELECT ${selectedColumns} FROM \`${table}\` ORDER BY created_at DESC, event_id DESC, farmers_id DESC`
      );
      res.json(rows);
    } catch (error) {
      console.error(`Fetch ${table} error:`, error.message);
      res.status(500).json({ message: `Failed to fetch ${table}` });
    }
  });

  // GET ONE, USING BOTH PRIMARY-KEY VALUES
  app.get(`${path}/:event_id/:farmers_id`, requireAuth, requireRole(...readRoles), async (req, res) => {
    try {
      const [rows] = await pool.query(
        `SELECT * FROM \`${table}\` WHERE ${whereSql}`,
        primaryKeys.map((key) => req.params[key])
      );

      if (rows.length === 0) {
        return res.status(404).json({ message: "Record not found" });
      }

      res.json(rows[0]);
    } catch (error) {
      console.error(`Get ${table} record error:`, error.message);
      res.status(500).json({ message: "Failed to fetch record" });
    }
  });

  // ADD
  app.post(path, requireAuth, requireRole(...createRoles), async (req, res) => {
    try {
      const submittedColumns = Object.keys(req.body).filter((column) =>
        columns.includes(column)
      );

      const missingKeys = primaryKeys.filter(
        (key) =>
          req.body[key] === undefined ||
          req.body[key] === null ||
          req.body[key] === ""
      );

      if (missingKeys.length > 0) {
        return res.status(400).json({
          message: `Required primary-key fields: ${missingKeys.join(", ")}`,
        });
      }

      const columnSql = submittedColumns
        .map((column) => `\`${column}\``)
        .join(", ");
      const placeholders = submittedColumns.map(() => "?").join(", ");
      const values = submittedColumns.map((column) => req.body[column]);

      await pool.query(
        `INSERT INTO \`${table}\` (${columnSql}) VALUES (${placeholders})`,
        values
      );

      res.status(201).json({ message: "Record added successfully" });
    } catch (error) {
      console.error(`Add ${table} error:`, error.message);

      if (error.code === "ER_DUP_ENTRY") {
        return res.status(409).json({
          message: "A record with these event and farmer IDs already exists.",
        });
      }

      if (error.code === "ER_NO_REFERENCED_ROW_2") {
        return res.status(409).json({
          message: "The selected event or farmer does not exist.",
        });
      }

      res.status(500).json({ message: "Failed to add record" });
    }
  });

  // EDIT NON-KEY FIELDS
  app.put(`${path}/:event_id/:farmers_id`, requireAuth, requireRole("admin"), async (req, res) => {
    try {
      const submittedColumns = Object.keys(req.body).filter(
        (column) => columns.includes(column) && !primaryKeys.includes(column)
      );

      if (submittedColumns.length === 0) {
        return res.status(400).json({
          message: "Provide at least one non-key field to update.",
        });
      }

      const assignments = submittedColumns
        .map((column) => `\`${column}\` = ?`)
        .join(", ");

      const values = submittedColumns.map((column) => req.body[column]);
      values.push(...primaryKeys.map((key) => req.params[key]));

      const [result] = await pool.query(
        `UPDATE \`${table}\` SET ${assignments} WHERE ${whereSql}`,
        values
      );

      if (result.affectedRows === 0) {
        const [existing] = await pool.query(
          `SELECT 1 FROM \`${table}\` WHERE ${whereSql}`,
          primaryKeys.map((key) => req.params[key])
        );

        if (existing.length === 0) {
          return res.status(404).json({ message: "Record not found" });
        }
      }

      res.json({ message: "Record updated successfully" });
    } catch (error) {
      console.error(`Update ${table} error:`, error.message);
      res.status(500).json({ message: "Failed to update record" });
    }
  });

  // DELETE USING BOTH KEY VALUES
  app.delete(`${path}/:event_id/:farmers_id`, requireAuth, requireRole("admin"), async (req, res) => {
    try {
      const [result] = await pool.query(
        `DELETE FROM \`${table}\` WHERE ${whereSql}`,
        primaryKeys.map((key) => req.params[key])
      );

      if (result.affectedRows === 0) {
        return res.status(404).json({ message: "Record not found" });
      }

      res.json({ message: "Record deleted successfully" });
    } catch (error) {
      console.error(`Delete ${table} error:`, error.message);
      res.status(500).json({ message: "Failed to delete record" });
    }
  });
}

registerCompositeCrudRoutes({
  path: "/api/attendance",
  table: "Attendance",
  primaryKeys: ["event_id", "farmers_id"],
  createRoles: ["admin", "trainer"],
  columns: [
    "event_id",
    "farmers_id",
    "attendance_date",
    "feedback_score",
    "votes",
  ],
});

registerCompositeCrudRoutes({
  path: "/api/product-adoption",
  table: "Product_adoption",
  primaryKeys: ["event_id", "farmers_id"],
  readRoles: ["admin", "trainer", "partner"],
  createRoles: ["admin", "trainer"],
  columns: [
    "farmers_id",
    "event_id",
    "product_name",
    "adoption_date",
    "adoption_status",
  ],
});

module.exports = app;
