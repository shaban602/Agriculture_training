
const express = require("express");
const cors = require("cors");
const { rateLimit } = require("express-rate-limit");
const pool = require("./config/db");

const {
  createSessionToken,
  hashPassword,
  requireAuth,
  requireRole,
  sessionCookie,
  verifyPassword,
} = require("./lib/auth");

const app = express();
const isProduction = process.env.NODE_ENV === "production";

const configuredOrigins = [
  process.env.APP_ORIGIN,
  process.env.CORS_ORIGINS,
]
  .filter(Boolean)
  .flatMap((origins) =>
    origins.split(",").map((origin) => origin.trim()).filter(Boolean)
  );

const vercelOrigins = [
  "VERCEL_URL",
  "VERCEL_PROJECT_PRODUCTION_URL",
]
  .map((name) => process.env[name])
  .filter(Boolean)
  .map(
    (host) =>
      `https://${host.replace(/^https?:\/\//, "").replace(/\/$/, "")}`
  );

const allowedOrigins = new Set([
  ...configuredOrigins,
  ...vercelOrigins,
]);

function isAllowedOrigin(origin) {
  return (
    !origin ||
    allowedOrigins.has(origin) ||
    (!isProduction &&
      /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/.test(origin))
  );
}

if (isProduction) {
  app.set("trust proxy", 1);
}

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: {
    message: "Too many sign-in attempts. Try again later.",
  },
});

const noticeSendLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 5,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: {
    message: "Too many meeting notices published. Try again later.",
  },
});

app.use(
  cors({
    origin(origin, callback) {
      if (isAllowedOrigin(origin)) {
        return callback(null, true);
      }

      return callback(new Error("Origin is not allowed."));
    },
    credentials: true,
  })
);

app.use(express.json({ limit: "1mb" }));

app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader(
    "Referrer-Policy",
    "strict-origin-when-cross-origin"
  );

  if (isProduction) {
    res.setHeader(
      "Strict-Transport-Security",
      "max-age=31536000; includeSubDomains"
    );
  }

  if (
    req.path.startsWith("/api/") &&
    ["POST", "PUT", "PATCH", "DELETE"].includes(req.method) &&
    !isAllowedOrigin(req.get("origin"))
  ) {
    return res.status(403).json({
      message: "Request origin is not allowed.",
    });
  }

  next();
});

// --------------------------------------------------
// BASIC ROUTES
// --------------------------------------------------

app.get("/", (req, res) => {
  res.json({
    message:
      "Atlantis Life Agriculture Training System Backend is running!",
  });
});

app.get("/api/health", (req, res) => {
  res.json({
    status: "success",
    message: "Backend API is working correctly",
  });
});

// --------------------------------------------------
// AUTHENTICATION
// --------------------------------------------------

app.post("/api/auth/login", loginLimiter, async (req, res) => {
  const username =
    typeof req.body.username === "string"
      ? req.body.username.trim()
      : "";

  const password =
    typeof req.body.password === "string"
      ? req.body.password
      : "";

  const expectedRole = req.body.expectedRole;

  if (
    !username ||
    !password ||
    username.length > 80 ||
    password.length > 1024
  ) {
    return res.status(400).json({
      message: "Enter a valid username and password.",
    });
  }

  if (
    expectedRole !== undefined &&
    !["admin", "trainer", "partner", "farmer"].includes(
      expectedRole
    )
  ) {
    return res.status(400).json({
      message: "Choose a valid account type.",
    });
  }

  try {
    const [users] = await pool.execute(
      `SELECT user_id, username, password_hash, role, farmer_id
       FROM Users
       WHERE username = ? AND is_active = 1
       LIMIT 1`,
      [username]
    );

    const user = users[0];

    if (
      !user ||
      !(await verifyPassword(password, user.password_hash))
    ) {
      return res.status(401).json({
        message: "Invalid username or password.",
      });
    }

    if (expectedRole && user.role !== expectedRole) {
      return res.status(403).json({
        message: `This account is registered as ${user.role}. Choose the matching workspace.`,
      });
    }

    if (user.role === "farmer" && !user.farmer_id) {
      return res.status(403).json({
        message:
          "This farmer account is not linked to a farmer record.",
      });
    }

    res.setHeader(
      "Set-Cookie",
      sessionCookie(createSessionToken(user))
    );

    res.setHeader("Cache-Control", "no-store");

    res.json({
      user: {
        id: user.user_id,
        username: user.username,
        role: user.role,
        farmerId: user.farmer_id || null,
      },
    });
  } catch (error) {
    console.error("Login error:", error.message);

    res.status(500).json({
      message: "Unable to sign in right now.",
    });
  }
});

app.post("/api/auth/logout", (req, res) => {
  res.setHeader("Set-Cookie", sessionCookie("", 0));
  res.status(204).end();
});

app.get("/api/auth/me", requireAuth, (req, res) => {
  res.setHeader("Cache-Control", "no-store");

  res.json({
    user: {
      id: req.user.id,
      username: req.user.username,
      role: req.user.role,
      farmerId: req.user.farmerId,
    },
  });
});

// --------------------------------------------------
// ADMIN: TRAINER AND PARTNER ACCOUNTS
// --------------------------------------------------

app.get(
  ["/api/user-accounts", "/api/trainer-accounts"],
  requireAuth,
  requireRole("admin"),
  async (req, res) => {
    try {
      const [accounts] = await pool.execute(
        `SELECT user_id, username, role, is_active, created_at
         FROM Users
         WHERE role IN ('trainer', 'partner')
         ORDER BY created_at DESC`
      );

      res.setHeader("Cache-Control", "no-store");
      res.json(accounts);
    } catch (error) {
      console.error("Fetch user accounts error:", error.message);

      res.status(500).json({
        message: "Failed to fetch user accounts.",
      });
    }
  }
);

app.post(
  ["/api/user-accounts", "/api/trainer-accounts"],
  requireAuth,
  requireRole("admin"),
  async (req, res) => {
    const body =
      req.body && typeof req.body === "object" ? req.body : {};

    const username =
      typeof body.username === "string"
        ? body.username.trim()
        : "";

    const password =
      typeof body.password === "string" ? body.password : "";

    const role =
      body.role === undefined ? "trainer" : body.role;

    if (!/^[a-zA-Z0-9._-]{3,80}$/.test(username)) {
      return res.status(400).json({
        message:
          "Username must be 3-80 characters and use letters, numbers, dots, underscores, or hyphens.",
      });
    }

    if (!["trainer", "partner"].includes(role)) {
      return res.status(400).json({
        message: "Account role must be trainer or partner.",
      });
    }

    if (password.length < 12 || password.length > 1024) {
      return res.status(400).json({
        message: "Password must be 12-1024 characters.",
      });
    }

    try {
      const passwordHash = await hashPassword(password);

      const [result] = await pool.execute(
        `INSERT INTO Users (username, password_hash, role)
         VALUES (?, ?, ?)`,
        [username, passwordHash, role]
      );

      const roleLabel =
        role === "partner" ? "Agrovet partner" : "Trainer";

      res.status(201).json({
        message: `${roleLabel} account created successfully.`,
        account: {
          id: result.insertId,
          username,
          role,
        },
      });
    } catch (error) {
      if (error.code === "ER_DUP_ENTRY") {
        return res.status(409).json({
          message: "That username already exists.",
        });
      }

      console.error("Create user account error:", error.message);

      res.status(500).json({
        message: "Unable to create the account.",
      });
    }
  }
);

// --------------------------------------------------
// ADMIN: CREATE FARMER ACCOUNTS
// --------------------------------------------------

app.post(
  "/api/farmer-accounts",
  requireAuth,
  requireRole("admin"),
  async (req, res) => {
    const farmerId = Number(req.body.farmer_id);

    const username =
      typeof req.body.username === "string"
        ? req.body.username.trim()
        : "";

    const password =
      typeof req.body.password === "string"
        ? req.body.password
        : "";

    if (!Number.isInteger(farmerId) || farmerId <= 0) {
      return res.status(400).json({
        message: "Select a valid farmer.",
      });
    }

    if (!/^[a-zA-Z0-9._-]{3,80}$/.test(username)) {
      return res.status(400).json({
        message: "Username must be 3-80 characters.",
      });
    }

    if (password.length < 12 || password.length > 1024) {
      return res.status(400).json({
        message: "Password must be 12-1024 characters.",
      });
    }

    try {
      const [farmers] = await pool.execute(
        `SELECT farmers_id
         FROM Farmers
         WHERE farmers_id = ?
         LIMIT 1`,
        [farmerId]
      );

      if (farmers.length === 0) {
        return res.status(404).json({
          message: "Farmer record not found.",
        });
      }

      const passwordHash = await hashPassword(password);

      const [result] = await pool.execute(
        `INSERT INTO Users
          (username, password_hash, role, farmer_id)
         VALUES (?, ?, 'farmer', ?)`,
        [username, passwordHash, farmerId]
      );

      res.status(201).json({
        message: "Farmer account created successfully.",
        account: {
          id: result.insertId,
          username,
          role: "farmer",
          farmerId,
        },
      });
    } catch (error) {
      if (error.code === "ER_DUP_ENTRY") {
        return res.status(409).json({
          message:
            "This username or farmer already has an account.",
        });
      }

      console.error("Create farmer account error:", error.message);

      res.status(500).json({
        message: "Unable to create farmer account.",
      });
    }
  }
);

// --------------------------------------------------
// MEETING NOTICES
// SMS HAS BEEN REPLACED WITH IN-APP NOTIFICATIONS
// --------------------------------------------------

app.get(
  "/api/meeting-notices",
  requireAuth,
  requireRole("admin", "trainer"),
  async (req, res) => {
    try {
      const [notices] = await pool.execute(
        `SELECT
          n.notice_id,
          n.event_id,
          n.message,
          n.status,
          n.created_at,
          n.sent_at,
          e.event_name,
          e.event_date,
          e.event_location,
          u.username AS created_by,
          COUNT(r.farmers_id) AS recipient_count,
          CASE
            WHEN n.status = 'sent'
            THEN COUNT(r.farmers_id)
            ELSE 0
          END AS sent_count,
          0 AS failed_count
        FROM Meeting_Notices n
        JOIN Events e ON e.event_id = n.event_id
        JOIN Users u ON u.user_id = n.created_by
        LEFT JOIN Meeting_Notice_Recipients r
          ON r.notice_id = n.notice_id
        GROUP BY
          n.notice_id,
          n.event_id,
          n.message,
          n.status,
          n.created_at,
          n.sent_at,
          e.event_name,
          e.event_date,
          e.event_location,
          u.username
        ORDER BY n.created_at DESC, n.notice_id DESC`
      );

      res.setHeader("Cache-Control", "no-store");

      res.json({
        notificationsEnabled: true,
        notices,
      });
    } catch (error) {
      console.error("Fetch meeting notices error:", error.message);

      if (error.code === "ER_NO_SUCH_TABLE") {
        return res.status(503).json({
          message:
            "Meeting notices are not set up yet. Apply the meeting notices database migration.",
        });
      }

      res.status(500).json({
        message: "Failed to fetch meeting notices.",
      });
    }
  }
);

app.post(
  "/api/meeting-notices",
  requireAuth,
  requireRole("admin", "trainer"),
  async (req, res) => {
    const body =
      req.body && typeof req.body === "object" ? req.body : {};

    const eventId = Number(body.event_id);

    const farmerIds = Array.isArray(body.farmer_ids)
      ? [...new Set(body.farmer_ids.map(Number))]
      : [];

    const message =
      typeof body.message === "string"
        ? body.message.trim()
        : "";

    if (!Number.isInteger(eventId) || eventId <= 0) {
      return res.status(400).json({
        message: "Select a valid training event.",
      });
    }

    if (
      farmerIds.length === 0 ||
      farmerIds.length > 50 ||
      farmerIds.some(
        (id) => !Number.isInteger(id) || id <= 0
      )
    ) {
      return res.status(400).json({
        message: "Select between 1 and 50 valid farmers.",
      });
    }

    if (!message || message.length > 500) {
      return res.status(400).json({
        message: "The notice message must be 1-500 characters.",
      });
    }

    let connection;

    try {
      connection = await pool.getConnection();
      await connection.beginTransaction();

      const [events] = await connection.execute(
        `SELECT event_id
         FROM Events
         WHERE event_id = ?
         LIMIT 1`,
        [eventId]
      );

      if (events.length === 0) {
        await connection.rollback();

        return res.status(404).json({
          message: "The selected training event was not found.",
        });
      }

      const placeholders = farmerIds.map(() => "?").join(", ");

      const [farmers] = await connection.query(
        `SELECT farmers_id
         FROM Farmers
         WHERE farmers_id IN (${placeholders})`,
        farmerIds
      );

      if (farmers.length !== farmerIds.length) {
        await connection.rollback();

        return res.status(400).json({
          message: "One or more selected farmers were not found.",
        });
      }

      const [noticeResult] = await connection.execute(
        `INSERT INTO Meeting_Notices
          (event_id, created_by, message)
         VALUES (?, ?, ?)`,
        [eventId, req.user.id, message]
      );

      const recipients = farmers.map((farmer) => [
        noticeResult.insertId,
        farmer.farmers_id,
      ]);

      await connection.query(
        `INSERT INTO Meeting_Notice_Recipients
          (notice_id, farmers_id)
         VALUES ?`,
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
          message:
            "Meeting notices are not set up yet. Apply the meeting notices database migration.",
        });
      }

      res.status(500).json({
        message: "Unable to save the meeting notice.",
      });
    } finally {
      if (connection) connection.release();
    }
  }
);

// --------------------------------------------------
// PUBLISH MEETING NOTICE AS AN IN-APP NOTIFICATION
// --------------------------------------------------

app.post(
  "/api/meeting-notices/:notice_id/send",
  requireAuth,
  requireRole("admin", "trainer"),
  noticeSendLimiter,
  async (req, res) => {
    const noticeId = Number(req.params.notice_id);

    if (!Number.isInteger(noticeId) || noticeId <= 0) {
      return res.status(400).json({
        message: "Invalid meeting notice.",
      });
    }

    let connection;

    try {
      connection = await pool.getConnection();
      await connection.beginTransaction();

      const [notices] = await connection.execute(
        `SELECT
          n.notice_id,
          n.event_id,
          n.message,
          n.status,
          e.event_name,
          e.event_date,
          e.event_location
        FROM Meeting_Notices n
        JOIN Events e ON e.event_id = n.event_id
        WHERE n.notice_id = ?
        FOR UPDATE`,
        [noticeId]
      );

      const notice = notices[0];

      if (!notice) {
        await connection.rollback();

        return res.status(404).json({
          message: "Meeting notice not found.",
        });
      }

      if (!["draft", "partial", "failed"].includes(notice.status)) {
        await connection.rollback();

        return res.status(409).json({
          message:
            "This meeting notice cannot be published in its current state.",
        });
      }

      const [recipients] = await connection.execute(
        `SELECT farmers_id
         FROM Meeting_Notice_Recipients
         WHERE notice_id = ?`,
        [noticeId]
      );

      if (recipients.length === 0) {
        await connection.rollback();

        return res.status(400).json({
          message: "This meeting notice has no selected farmers.",
        });
      }

      const eventDate = notice.event_date
        ? String(notice.event_date).slice(0, 10)
        : "To be confirmed";

      const location =
        notice.event_location || "To be confirmed";

      const notificationTitle =
        `Training Meeting: ${notice.event_name}`;

      const notificationMessage =
        `${notice.message}\n\n` +
        `Training: ${notice.event_name}\n` +
        `Date: ${eventDate}\n` +
        `Location: ${location}`;

      const [notificationResult] = await connection.execute(
        `INSERT INTO Notifications
          (title, message, created_by)
         VALUES (?, ?, ?)`,
        [notificationTitle, notificationMessage, req.user.id]
      );

      const notificationId = notificationResult.insertId;

      const recipientRows = recipients.map((recipient) => [
        notificationId,
        recipient.farmers_id,
      ]);

      await connection.query(
        `INSERT INTO Notification_Recipients
          (notification_id, farmers_id)
         VALUES ?`,
        [recipientRows]
      );

      await connection.execute(
        `UPDATE Meeting_Notices
         SET status = 'sent',
             sent_at = CURRENT_TIMESTAMP(6)
         WHERE notice_id = ?`,
        [noticeId]
      );

      await connection.commit();

      res.json({
        message: "Meeting notification published successfully.",
        notification_id: notificationId,
        recipient_count: recipients.length,
      });
    } catch (error) {
      if (connection) await connection.rollback();

      console.error(
        "Publish meeting notification error:",
        error.message
      );

      res.status(500).json({
        message: "Unable to publish the meeting notification.",
      });
    } finally {
      if (connection) connection.release();
    }
  }
);

// --------------------------------------------------
// IN-APP NOTIFICATIONS
// --------------------------------------------------

// ADMIN AND TRAINER: CREATE A NOTIFICATION

app.post(
  "/api/notifications",
  requireAuth,
  requireRole("admin", "trainer"),
  async (req, res) => {
    const title =
      typeof req.body.title === "string"
        ? req.body.title.trim()
        : "";

    const message =
      typeof req.body.message === "string"
        ? req.body.message.trim()
        : "";

    const farmerIds = Array.isArray(req.body.farmer_ids)
      ? [...new Set(req.body.farmer_ids.map(Number))]
      : [];

    if (!title || title.length > 150) {
      return res.status(400).json({
        message: "Title must contain 1-150 characters.",
      });
    }

    if (!message || message.length > 5000) {
      return res.status(400).json({
        message: "Message must contain 1-5000 characters.",
      });
    }

    if (
      farmerIds.length === 0 ||
      farmerIds.length > 500 ||
      farmerIds.some(
        (id) => !Number.isInteger(id) || id <= 0
      )
    ) {
      return res.status(400).json({
        message: "Select between 1 and 500 valid farmers.",
      });
    }

    let connection;

    try {
      connection = await pool.getConnection();
      await connection.beginTransaction();

      const placeholders = farmerIds.map(() => "?").join(", ");

      const [farmers] = await connection.query(
        `SELECT farmers_id
         FROM Farmers
         WHERE farmers_id IN (${placeholders})`,
        farmerIds
      );

      if (farmers.length !== farmerIds.length) {
        await connection.rollback();

        return res.status(400).json({
          message: "One or more selected farmers were not found.",
        });
      }

      const [result] = await connection.execute(
        `INSERT INTO Notifications
          (title, message, created_by)
         VALUES (?, ?, ?)`,
        [title, message, req.user.id]
      );

      const recipients = farmers.map((farmer) => [
        result.insertId,
        farmer.farmers_id,
      ]);

      await connection.query(
        `INSERT INTO Notification_Recipients
          (notification_id, farmers_id)
         VALUES ?`,
        [recipients]
      );

      await connection.commit();

      res.status(201).json({
        message: "Notification published successfully.",
        notification_id: result.insertId,
        recipient_count: recipients.length,
      });
    } catch (error) {
      if (connection) await connection.rollback();

      console.error("Create notification error:", error.message);

      res.status(500).json({
        message: "Unable to create notification.",
      });
    } finally {
      if (connection) connection.release();
    }
  }
);

// ADMIN AND TRAINER: VIEW NOTIFICATION HISTORY

app.get(
  "/api/notifications",
  requireAuth,
  requireRole("admin", "trainer"),
  async (req, res) => {
    try {
      const [notifications] = await pool.execute(
        `SELECT
          n.notification_id,
          n.title,
          n.message,
          n.created_at,
          u.username AS created_by,
          COUNT(r.farmers_id) AS recipient_count,
          SUM(
            CASE WHEN r.is_read = 1 THEN 1 ELSE 0 END
          ) AS read_count
        FROM Notifications n
        JOIN Users u ON u.user_id = n.created_by
        LEFT JOIN Notification_Recipients r
          ON r.notification_id = n.notification_id
        GROUP BY
          n.notification_id,
          n.title,
          n.message,
          n.created_at,
          u.username
        ORDER BY n.created_at DESC`
      );

      res.setHeader("Cache-Control", "no-store");
      res.json(notifications);
    } catch (error) {
      console.error("Fetch notifications error:", error.message);

      res.status(500).json({
        message: "Unable to fetch notifications.",
      });
    }
  }
);

// FARMER: VIEW OWN NOTIFICATIONS

app.get(
  "/api/farmer/notifications",
  requireAuth,
  requireRole("farmer"),
  async (req, res) => {
    try {
      const [notifications] = await pool.execute(
        `SELECT
          n.notification_id,
          n.title,
          n.message,
          n.created_at,
          r.is_read,
          r.read_at
        FROM Notification_Recipients r
        JOIN Notifications n
          ON n.notification_id = r.notification_id
        WHERE r.farmers_id = ?
        ORDER BY n.created_at DESC`,
        [req.user.farmerId]
      );

      res.setHeader("Cache-Control", "no-store");
      res.json(notifications);
    } catch (error) {
      console.error(
        "Fetch farmer notifications error:",
        error.message
      );

      res.status(500).json({
        message: "Unable to fetch your notifications.",
      });
    }
  }
);

// FARMER: COUNT UNREAD NOTIFICATIONS

app.get(
  "/api/farmer/notifications/unread-count",
  requireAuth,
  requireRole("farmer"),
  async (req, res) => {
    try {
      const [rows] = await pool.execute(
        `SELECT COUNT(*) AS unread_count
         FROM Notification_Recipients
         WHERE farmers_id = ? AND is_read = 0`,
        [req.user.farmerId]
      );

      res.json({
        unread_count: Number(rows[0].unread_count),
      });
    } catch (error) {
      console.error(
        "Unread notification count error:",
        error.message
      );

      res.status(500).json({
        message: "Unable to count unread notifications.",
      });
    }
  }
);

// FARMER: MARK A NOTIFICATION AS READ

app.patch(
  "/api/farmer/notifications/:notification_id/read",
  requireAuth,
  requireRole("farmer"),
  async (req, res) => {
    const notificationId = Number(
      req.params.notification_id
    );

    if (
      !Number.isInteger(notificationId) ||
      notificationId <= 0
    ) {
      return res.status(400).json({
        message: "Invalid notification.",
      });
    }

    try {
      const [result] = await pool.execute(
        `UPDATE Notification_Recipients
         SET is_read = 1,
             read_at = CURRENT_TIMESTAMP(6)
         WHERE notification_id = ?
           AND farmers_id = ?`,
        [notificationId, req.user.farmerId]
      );

      if (result.affectedRows === 0) {
        const [existing] = await pool.execute(
          `SELECT notification_id
           FROM Notification_Recipients
           WHERE notification_id = ?
             AND farmers_id = ?
           LIMIT 1`,
          [notificationId, req.user.farmerId]
        );

        if (existing.length === 0) {
          return res.status(404).json({
            message: "Notification not found.",
          });
        }
      }

      res.json({
        message: "Notification marked as read.",
      });
    } catch (error) {
      console.error(
        "Mark notification as read error:",
        error.message
      );

      res.status(500).json({
        message: "Unable to update notification.",
      });
    }
  }
);

// --------------------------------------------------
// DATABASE TEST
// --------------------------------------------------

app.get(
  "/api/test-db",
  requireAuth,
  requireRole("admin"),
  async (req, res) => {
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
  }
);

// --------------------------------------------------
// SHARED CRUD ROUTE CREATOR
// TABLES WITH ONE AUTO-INCREMENT PRIMARY KEY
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

  app.get(
    path,
    requireAuth,
    requireRole(...readRoles),
    async (req, res) => {
      try {
        const selectedColumns = columns
          .map((column) => `\`${column}\``)
          .join(", ");

        const [rows] = await pool.query(
          `SELECT ${selectedColumns}
           FROM \`${table}\`
           ORDER BY created_at DESC, \`${primaryKey}\` DESC`
        );

        res.json(rows);
      } catch (error) {
        console.error(`Fetch ${table} error:`, error.message);

        res.status(500).json({
          message: `Failed to fetch ${table}`,
        });
      }
    }
  );

  // GET ONE RECORD

  app.get(
    `${path}/:${primaryKey}`,
    requireAuth,
    requireRole(...readRoles),
    async (req, res) => {
      try {
        const [rows] = await pool.query(
          `SELECT *
           FROM \`${table}\`
           WHERE \`${primaryKey}\` = ?`,
          [req.params[primaryKey]]
        );

        if (rows.length === 0) {
          return res.status(404).json({
            message: "Record not found",
          });
        }

        res.json(rows[0]);
      } catch (error) {
        console.error(
          `Get ${table} record error:`,
          error.message
        );

        res.status(500).json({
          message: "Failed to fetch record",
        });
      }
    }
  );

  // ADD RECORD

  app.post(
    path,
    requireAuth,
    requireRole(...createRoles),
    async (req, res) => {
      try {
        const submittedColumns = Object.keys(req.body).filter(
          (column) =>
            columns.includes(column) &&
            column !== primaryKey
        );

        if (submittedColumns.length === 0) {
          return res.status(400).json({
            message: "No valid fields supplied",
          });
        }

        const values = submittedColumns.map(
          (column) => req.body[column]
        );

        const columnSql = submittedColumns
          .map((column) => `\`${column}\``)
          .join(", ");

        const placeholders = submittedColumns
          .map(() => "?")
          .join(", ");

        const [result] = await pool.query(
          `INSERT INTO \`${table}\`
            (${columnSql})
           VALUES (${placeholders})`,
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
            message:
              "This record conflicts with a related database record.",
          });
        }

        res.status(500).json({
          message:
            "Failed to add record. Check the supplied fields.",
        });
      }
    }
  );

  // EDIT RECORD

  app.put(
    `${path}/:${primaryKey}`,
    requireAuth,
    requireRole("admin"),
    async (req, res) => {
      try {
        const submittedColumns = Object.keys(req.body).filter(
          (column) =>
            columns.includes(column) &&
            column !== primaryKey
        );

        if (submittedColumns.length === 0) {
          return res.status(400).json({
            message: "Provide at least one field to update.",
          });
        }

        const assignments = submittedColumns
          .map((column) => `\`${column}\` = ?`)
          .join(", ");

        const values = submittedColumns.map(
          (column) => req.body[column]
        );

        values.push(req.params[primaryKey]);

        const [result] = await pool.query(
          `UPDATE \`${table}\`
           SET ${assignments}
           WHERE \`${primaryKey}\` = ?`,
          values
        );

        if (result.affectedRows === 0) {
          const [existing] = await pool.query(
            `SELECT 1
             FROM \`${table}\`
             WHERE \`${primaryKey}\` = ?`,
            [req.params[primaryKey]]
          );

          if (existing.length === 0) {
            return res.status(404).json({
              message: "Record not found",
            });
          }
        }

        res.json({
          message: "Record updated successfully",
        });
      } catch (error) {
        console.error(
          `Update ${table} error:`,
          error.message
        );

        res.status(500).json({
          message:
            "Failed to update record. Check related records and field values.",
        });
      }
    }
  );

  // DELETE RECORD

  app.delete(
    `${path}/:${primaryKey}`,
    requireAuth,
    requireRole("admin"),
    async (req, res) => {
      try {
        const [result] = await pool.query(
          `DELETE FROM \`${table}\`
           WHERE \`${primaryKey}\` = ?`,
          [req.params[primaryKey]]
        );

        if (result.affectedRows === 0) {
          return res.status(404).json({
            message: "Record not found",
          });
        }

        res.json({
          message: "Record deleted successfully",
        });
      } catch (error) {
        console.error(
          `Delete ${table} error:`,
          error.message
        );

        if (error.code === "ER_ROW_IS_REFERENCED_2") {
          return res.status(409).json({
            message:
              "This record is used by other records. Delete or reassign those related records first.",
          });
        }

        res.status(500).json({
          message: "Failed to delete record",
        });
      }
    }
  );
}

// --------------------------------------------------
// SINGLE PRIMARY-KEY TABLES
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
  columns: [
    "topic_id",
    "topic_name",
    "description",
  ],
});

// --------------------------------------------------
// COMPOSITE-KEY CRUD ROUTES
// ATTENDANCE AND PRODUCT ADOPTION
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

  app.get(
    path,
    requireAuth,
    requireRole(...readRoles),
    async (req, res) => {
      try {
        const selectedColumns = columns
          .map((column) => `\`${column}\``)
          .join(", ");

        const [rows] = await pool.query(
          `SELECT ${selectedColumns}
           FROM \`${table}\`
           ORDER BY created_at DESC, event_id DESC, farmers_id DESC`
        );

        res.json(rows);
      } catch (error) {
        console.error(`Fetch ${table} error:`, error.message);

        res.status(500).json({
          message: `Failed to fetch ${table}`,
        });
      }
    }
  );

  // GET ONE

  app.get(
    `${path}/:event_id/:farmers_id`,
    requireAuth,
    requireRole(...readRoles),
    async (req, res) => {
      try {
        const [rows] = await pool.query(
          `SELECT *
           FROM \`${table}\`
           WHERE ${whereSql}`,
          primaryKeys.map((key) => req.params[key])
        );

        if (rows.length === 0) {
          return res.status(404).json({
            message: "Record not found",
          });
        }

        res.json(rows[0]);
      } catch (error) {
        console.error(
          `Get ${table} record error:`,
          error.message
        );

        res.status(500).json({
          message: "Failed to fetch record",
        });
      }
    }
  );

  // ADD

  app.post(
    path,
    requireAuth,
    requireRole(...createRoles),
    async (req, res) => {
      try {
        const submittedColumns = Object.keys(req.body).filter(
          (column) => columns.includes(column)
        );

        const missingKeys = primaryKeys.filter(
          (key) =>
            req.body[key] === undefined ||
            req.body[key] === null ||
            req.body[key] === ""
        );

        if (missingKeys.length > 0) {
          return res.status(400).json({
            message:
              `Required primary-key fields: ${missingKeys.join(", ")}`,
          });
        }

        const columnSql = submittedColumns
          .map((column) => `\`${column}\``)
          .join(", ");

        const placeholders = submittedColumns
          .map(() => "?")
          .join(", ");

        const values = submittedColumns.map(
          (column) => req.body[column]
        );

        await pool.query(
          `INSERT INTO \`${table}\`
            (${columnSql})
           VALUES (${placeholders})`,
          values
        );

        res.status(201).json({
          message: "Record added successfully",
        });
      } catch (error) {
        console.error(`Add ${table} error:`, error.message);

        if (error.code === "ER_DUP_ENTRY") {
          return res.status(409).json({
            message:
              "A record with these event and farmer IDs already exists.",
          });
        }

        if (error.code === "ER_NO_REFERENCED_ROW_2") {
          return res.status(409).json({
            message: "The selected event or farmer does not exist.",
          });
        }

        res.status(500).json({
          message: "Failed to add record",
        });
      }
    }
  );

  // EDIT NON-KEY FIELDS

  app.put(
    `${path}/:event_id/:farmers_id`,
    requireAuth,
    requireRole("admin"),
    async (req, res) => {
      try {
        const submittedColumns = Object.keys(req.body).filter(
          (column) =>
            columns.includes(column) &&
            !primaryKeys.includes(column)
        );

        if (submittedColumns.length === 0) {
          return res.status(400).json({
            message:
              "Provide at least one non-key field to update.",
          });
        }

        const assignments = submittedColumns
          .map((column) => `\`${column}\` = ?`)
          .join(", ");

        const values = submittedColumns.map(
          (column) => req.body[column]
        );

        values.push(
          ...primaryKeys.map((key) => req.params[key])
        );

        const [result] = await pool.query(
          `UPDATE \`${table}\`
           SET ${assignments}
           WHERE ${whereSql}`,
          values
        );

        if (result.affectedRows === 0) {
          const [existing] = await pool.query(
            `SELECT 1
             FROM \`${table}\`
             WHERE ${whereSql}`,
            primaryKeys.map((key) => req.params[key])
          );

          if (existing.length === 0) {
            return res.status(404).json({
              message: "Record not found",
            });
          }
        }

        res.json({
          message: "Record updated successfully",
        });
      } catch (error) {
        console.error(
          `Update ${table} error:`,
          error.message
        );

        res.status(500).json({
          message: "Failed to update record",
        });
      }
    }
  );

  // DELETE

  app.delete(
    `${path}/:event_id/:farmers_id`,
    requireAuth,
    requireRole("admin"),
    async (req, res) => {
      try {
        const [result] = await pool.query(
          `DELETE FROM \`${table}\`
           WHERE ${whereSql}`,
          primaryKeys.map((key) => req.params[key])
        );

        if (result.affectedRows === 0) {
          return res.status(404).json({
            message: "Record not found",
          });
        }

        res.json({
          message: "Record deleted successfully",
        });
      } catch (error) {
        console.error(
          `Delete ${table} error:`,
          error.message
        );

        res.status(500).json({
          message: "Failed to delete record",
        });
      }
    }
  );
}

// --------------------------------------------------
// ATTENDANCE
// --------------------------------------------------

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

// --------------------------------------------------
// PRODUCT ADOPTION
// --------------------------------------------------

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

// --------------------------------------------------
// EXPORT APPLICATION
// --------------------------------------------------

module.exports = app;
