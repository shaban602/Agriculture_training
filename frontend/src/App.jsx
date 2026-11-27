
import { useCallback, useEffect, useState } from "react";
import "./App.css";

const API = (import.meta.env.VITE_API_URL || "/api").replace(/\/$/, "");

const loginRoles = [
  {
    role: "admin",
    title: "Administrator",
    description: "Manage users, farmers, trainers, events, attendance, and meeting notices.",
  },
  {
    role: "trainer",
    title: "Trainer",
    description: "Register farmers, plan field training, record attendance, and track product adoption.",
  },
  {
    role: "partner",
    title: "Agrovet partner",
    description: "View training events and follow product adoption.",
  },
  {
    role: "farmer",
    title: "Farmer",
    description: "View meeting invitations and other notifications.",
  },
];

const sections = [
  { name: "Dashboard", icon: "▦" },
  { name: "User Accounts", icon: "♙" },
  { name: "Farmers", icon: "♙" },
  { name: "Trainers", icon: "♧" },
  { name: "Training Events", icon: "▣" },
  { name: "Meeting Notices", icon: "✉" },
  { name: "Notifications", icon: "✉" },
  { name: "Attendance", icon: "✓" },
  { name: "Product Adoption", icon: "↗" },
  { name: "Expenses", icon: "$" },
  { name: "Training Topics", icon: "≡" },
];

const configurations = {
  Farmers: {
    endpoint: "farmers",
    fields: [
      { key: "farmers_id", label: "Farmer ID", type: "number", required: true },
      { key: "full_name", label: "Full name" },
      { key: "farmers_email", label: "Email" },
      { key: "farmers_contact", label: "Contact" },
      { key: "farmers_lacation", label: "Location" },
      { key: "joined_date", label: "Joined date", type: "date" },
    ],
    id: "farmers_id",
  },
  Trainers: {
    endpoint: "trainers",
    fields: [
      { key: "trainer_id", label: "Trainer ID", type: "number", required: true },
      { key: "full_name", label: "Full name" },
      { key: "trainer_email", label: "Email" },
      { key: "trainer_contact", label: "Contact" },
      { key: "trainer_region", label: "Region" },
      { key: "hire_date", label: "Hire date", type: "date" },
    ],
    id: "trainer_id",
  },
  "Training Events": {
    endpoint: "events",
    fields: [
      { key: "event_id", label: "Event ID", type: "number", required: true },
      {
        key: "trainer_id",
        label: "Trainer",
        type: "select",
        optionsFrom: "Trainers",
        optionKey: "trainer_id",
        optionLabel: "full_name",
      },
      { key: "event_name", label: "Event name" },
      { key: "event_date", label: "Date", type: "date" },
      { key: "event_location", label: "Location" },
      { key: "event_topic", label: "Topic" },
      { key: "maxparticipants", label: "Maximum participants", type: "number" },
    ],
    id: "event_id",
  },
  Attendance: {
    endpoint: "attendance",
    fields: [
      {
        key: "farmers_id",
        label: "Farmer",
        type: "select",
        optionsFrom: "Farmers",
        optionKey: "farmers_id",
        optionLabel: "full_name",
        required: true,
      },
      {
        key: "event_id",
        label: "Training event",
        type: "select",
        optionsFrom: "Training Events",
        optionKey: "event_id",
        optionLabel: "event_name",
        required: true,
      },
      { key: "attendance_date", label: "Attendance date", type: "date" },
      { key: "feedback_score", label: "Feedback score", type: "number" },
      { key: "votes", label: "Votes", type: "number" },
    ],
    id: null,
    keys: ["event_id", "farmers_id"],
  },
  "Product Adoption": {
    endpoint: "product-adoption",
    fields: [
      {
        key: "event_id",
        label: "Training event",
        type: "select",
        optionsFrom: "Training Events",
        optionKey: "event_id",
        optionLabel: "event_name",
        required: true,
      },
      {
        key: "farmers_id",
        label: "Farmer",
        type: "select",
        optionsFrom: "Farmers",
        optionKey: "farmers_id",
        optionLabel: "full_name",
        required: true,
      },
      { key: "product_name", label: "Product name" },
      { key: "adoption_date", label: "Adoption date", type: "date" },
      { key: "adoption_status", label: "Adoption status" },
    ],
    id: null,
    keys: ["event_id", "farmers_id"],
  },
  Expenses: {
    endpoint: "expenses",
    fields: [
      { key: "expense_id", label: "Expense ID", type: "number", required: true },
      {
        key: "event_id",
        label: "Training event",
        type: "select",
        optionsFrom: "Training Events",
        optionKey: "event_id",
        optionLabel: "event_name",
      },
      { key: "expense_name", label: "Expense name" },
      { key: "expense_description", label: "Description" },
      { key: "expense_date", label: "Expense date", type: "date" },
      { key: "amount", label: "Amount", type: "number" },
    ],
    id: "expense_id",
  },
  "Training Topics": {
    endpoint: "training-topics",
    fields: [
      { key: "topic_id", label: "Topic ID", type: "number", required: true },
      { key: "topic_name", label: "Topic name", required: true },
      { key: "description", label: "Description" },
    ],
    id: "topic_id",
  },
};

function normalizeRows(result) {
  if (Array.isArray(result)) return result;
  if (Array.isArray(result?.data)) return result.data;
  if (Array.isArray(result?.records)) return result.records;
  return [];
}

function displayValue(value) {
  if (value === null || value === undefined || value === "") {
    return "—";
  }

  if (
    typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}T/.test(value)
  ) {
    return value.slice(0, 10);
  }

  return String(value);
}

function UserAccounts() {
  const [accounts, setAccounts] = useState([]);
  const [farmers, setFarmers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [credentials, setCredentials] = useState({
    username: "",
    password: "",
    role: "trainer",
    farmer_id: "",
  });

  const loadAccounts = useCallback(async () => {
    setLoading(true);
    setError("");

    try {
      const [accountsResponse, farmersResponse] = await Promise.all([
        fetch(`${API}/user-accounts`, { credentials: "include" }),
        fetch(`${API}/farmers`, { credentials: "include" }),
      ]);
      const [accountResult, farmerResult] = await Promise.all([
        accountsResponse.json().catch(() => null),
        farmersResponse.json().catch(() => null),
      ]);
      if (!accountsResponse.ok) {
        throw new Error(accountResult?.message || "Unable to load user accounts.");
      }
      if (!farmersResponse.ok) {
        throw new Error(farmerResult?.message || "Unable to load farmers.");
      }
      if (!Array.isArray(accountResult) || !Array.isArray(farmerResult)) {
        throw new Error("Account service returned an invalid response.");
      }
      setAccounts(accountResult);
      setFarmers(farmerResult);
    } catch (requestError) {
      setError(requestError.message || "Unable to load user accounts.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    Promise.resolve().then(loadAccounts);
  }, [loadAccounts]);

  async function createAccount(event) {
    event.preventDefault();
    setSaving(true);
    setError("");
    setNotice("");

    try {
      const isFarmer = credentials.role === "farmer";
      const response = await fetch(`${API}${isFarmer ? "/farmer-accounts" : "/user-accounts"}`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          isFarmer
            ? {
                username: credentials.username,
                password: credentials.password,
                farmer_id: Number(credentials.farmer_id),
              }
            : {
                username: credentials.username,
                password: credentials.password,
                role: credentials.role,
              }
        ),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(result?.message || "Unable to create the account.");
      }
      if (typeof result?.account?.username !== "string") {
        throw new Error("User account service returned an invalid response.");
      }
      setCredentials({ username: "", password: "", role: "trainer", farmer_id: "" });
      setNotice(
        `${result.account.role === "farmer" ? "Farmer" : result.account.role === "partner" ? "Agrovet partner" : "Trainer"} account "${result.account.username}" created.`
      );
      await loadAccounts();
    } catch (requestError) {
      setError(requestError.message || "Unable to create the account.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="records-panel account-management">
      <div className="section-heading">
        <div>
          <h2>User Accounts</h2>
          <p>Create trainer, Agrovet partner, and farmer sign-ins.</p>
        </div>
      </div>

      {error && <div className="alert error-alert" role="alert">{error}</div>}
      {notice && <div className="alert" role="status">{notice}</div>}

      <form className="account-form" onSubmit={createAccount}>
        <h3>Create a user login</h3>
        <div className="account-form-fields">
          <label>
            Account role
            <select
              value={credentials.role}
              onChange={(event) =>
                setCredentials((previous) => ({ ...previous, role: event.target.value }))
              }
            >
              <option value="trainer">Trainer</option>
              <option value="partner">Agrovet partner</option>
              <option value="farmer">Farmer</option>
            </select>
          </label>
          {credentials.role === "farmer" && (
            <label>
              Linked farmer
              <select
                required
                value={credentials.farmer_id}
                onChange={(event) =>
                  setCredentials((previous) => ({
                    ...previous,
                    farmer_id: event.target.value,
                  }))
                }
              >
                <option value="">Select a farmer</option>
                {farmers.map((farmer) => (
                  <option key={farmer.farmers_id} value={farmer.farmers_id}>
                    {farmer.full_name || `Farmer #${farmer.farmers_id}`} (#{farmer.farmers_id})
                  </option>
                ))}
              </select>
            </label>
          )}
          <label>
            Username
            <input
              autoComplete="off"
              minLength={3}
              maxLength={80}
              pattern="[a-zA-Z0-9._-]+"
              required
              value={credentials.username}
              onChange={(event) =>
                setCredentials((previous) => ({ ...previous, username: event.target.value }))
              }
            />
          </label>
          <label>
            Temporary password
            <input
              type="password"
              autoComplete="new-password"
              minLength={12}
              maxLength={1024}
              required
              value={credentials.password}
              onChange={(event) =>
                setCredentials((previous) => ({ ...previous, password: event.target.value }))
              }
            />
            <span>Use at least 12 characters and share it securely with the account holder.</span>
          </label>
          <button className="primary-button" type="submit" disabled={saving}>
            {saving ? "Creating..." : "Create account"}
          </button>
        </div>
      </form>

      <div className="account-list">
        <div className="section-heading">
          <div>
            <h3>Existing user logins</h3>
            <p>Only usernames and account status are shown here.</p>
          </div>
          <button className="secondary-button" type="button" onClick={loadAccounts} disabled={loading}>
            Refresh
          </button>
        </div>
        {loading ? (
          <p className="empty-state">Loading user accounts...</p>
        ) : accounts.length === 0 ? (
          <p className="empty-state">No user accounts have been created yet.</p>
        ) : (
          <div className="table-wrapper">
            <table>
              <thead>
                <tr><th>Username</th><th>Role</th><th>Status</th><th>Created</th></tr>
              </thead>
              <tbody>
                {accounts.map((account) => (
                  <tr key={account.user_id}>
                    <td>{account.username}</td>
                    <td>{account.role === "partner" ? "Agrovet partner" : "Trainer"}</td>
                    <td>{account.is_active ? "Active" : "Inactive"}</td>
                    <td>{displayValue(account.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}

function MeetingNotices({ events, farmers }) {
  const [notices, setNotices] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [publishingId, setPublishingId] = useState(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [location, setLocation] = useState("");
  const [draft, setDraft] = useState({ event_id: "", message: "", farmer_ids: [] });

  const loadNotices = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch(`${API}/meeting-notices`, { credentials: "include" });
      const result = await response.json().catch(() => null);
      if (!response.ok) throw new Error(result?.message || "Unable to load meeting notices.");
      if (!Array.isArray(result?.notices) || result.notificationsEnabled !== true) {
        throw new Error("Meeting notice service returned an invalid response.");
      }
      setNotices(result.notices);
    } catch (requestError) {
      setError(requestError.message || "Unable to load meeting notices.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { Promise.resolve().then(loadNotices); }, [loadNotices]);

  const locations = [...new Set(farmers.map((farmer) => farmer.farmers_lacation).filter(Boolean))].sort();
  const filteredFarmers = farmers.filter((farmer) => !location || farmer.farmers_lacation === location);
  const selectedIds = new Set(draft.farmer_ids);

  function toggleFarmer(farmerId) {
    setDraft((previous) => {
      const selected = new Set(previous.farmer_ids);
      if (selected.has(farmerId)) selected.delete(farmerId);
      else if (selected.size < 50) selected.add(farmerId);
      return { ...previous, farmer_ids: [...selected] };
    });
  }

  async function publishNotice(event) {
    event.preventDefault();
    setSaving(true);
    setError("");
    setMessage("");
    try {
      const createResponse = await fetch(`${API}/meeting-notices`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(draft),
      });
      const created = await createResponse.json().catch(() => null);
      if (!createResponse.ok || !Number.isInteger(created?.notice_id)) {
        throw new Error(created?.message || "Unable to save the meeting notice.");
      }
      setPublishingId(created.notice_id);
      const publishResponse = await fetch(`${API}/meeting-notices/${created.notice_id}/send`, {
        method: "POST",
        credentials: "include",
      });
      const published = await publishResponse.json().catch(() => null);
      if (!publishResponse.ok) throw new Error(published?.message || "Unable to publish the meeting notice.");
      setDraft({ event_id: "", message: "", farmer_ids: [] });
      setMessage(`Meeting notification published to ${published.recipient_count} farmer(s).`);
      await loadNotices();
    } catch (requestError) {
      setError(requestError.message || "Unable to publish the meeting notice.");
    } finally {
      setSaving(false);
      setPublishingId(null);
    }
  }

  async function publishDraft(item) {
    setPublishingId(item.notice_id);
    setError("");
    setMessage("");
    try {
      const response = await fetch(`${API}/meeting-notices/${item.notice_id}/send`, {
        method: "POST",
        credentials: "include",
      });
      const result = await response.json().catch(() => null);
      if (!response.ok) throw new Error(result?.message || "Unable to publish the meeting notice.");
      setMessage(`Meeting notification published to ${result.recipient_count} farmer(s).`);
      await loadNotices();
    } catch (requestError) {
      setError(requestError.message || "Unable to publish the meeting notice.");
    } finally {
      setPublishingId(null);
    }
  }

  return (
    <section className="records-panel meeting-notices">
      <div className="section-heading"><div><h2>Meeting Notices</h2><p>Publish training meeting invitations to farmers through their in-app inbox.</p></div></div>
      {error && <div className="alert error-alert" role="alert">{error}</div>}
      {message && <div className="alert" role="status">{message}</div>}
      <form className="notice-form" onSubmit={publishNotice}>
        <h3>Create an in-app meeting notification</h3>
        <label>Training event
          <select required value={draft.event_id} onChange={(event) => setDraft((previous) => ({ ...previous, event_id: event.target.value }))}>
            <option value="">Select a training event</option>
            {events.map((event) => <option key={event.event_id} value={event.event_id}>{event.event_name} - {displayValue(event.event_date)} ({event.event_location || "Location to be confirmed"})</option>)}
          </select>
        </label>
        <label>Message to farmers
          <textarea required maxLength={500} rows={4} value={draft.message} onChange={(event) => setDraft((previous) => ({ ...previous, message: event.target.value }))} />
          <span className="notice-hint">Event name, date, and location are added automatically.</span>
        </label>
        <div className="recipient-picker">
          <div className="recipient-picker-heading"><div><strong>Choose farmer recipients</strong><span>{draft.farmer_ids.length} selected (maximum 50)</span></div>
            <select aria-label="Filter farmers by location" value={location} onChange={(event) => setLocation(event.target.value)}><option value="">All locations</option>{locations.map((item) => <option key={item} value={item}>{item}</option>)}</select>
          </div>
          <div className="recipient-actions">
            <button className="text-button" type="button" onClick={() => setDraft((previous) => ({ ...previous, farmer_ids: filteredFarmers.map((farmer) => farmer.farmers_id).slice(0, 50) }))}>Select all in this list</button>
            <button className="text-button" type="button" onClick={() => setDraft((previous) => ({ ...previous, farmer_ids: [] }))}>Clear selection</button>
          </div>
          <div className="recipient-list">
            {filteredFarmers.map((farmer) => (
              <label key={farmer.farmers_id} className="recipient-option">
                <input type="checkbox" checked={selectedIds.has(farmer.farmers_id)} disabled={!selectedIds.has(farmer.farmers_id) && draft.farmer_ids.length >= 50} onChange={() => toggleFarmer(farmer.farmers_id)} />
                <span>{farmer.full_name || `Farmer #${farmer.farmers_id}`}</span><small>{farmer.farmers_lacation || "Location not listed"}</small>
              </label>
            ))}
          </div>
        </div>
        <button className="primary-button" type="submit" disabled={saving || !draft.event_id || draft.farmer_ids.length === 0 || !draft.message.trim()}>{saving ? "Publishing..." : "Publish in-app notice"}</button>
      </form>
      <div className="notice-history">
        <div className="section-heading"><div><h3>Notice history</h3><p>Review and publish meeting notifications.</p></div><button className="secondary-button" type="button" onClick={loadNotices} disabled={loading}>Refresh</button></div>
        {loading ? <p className="empty-state">Loading notices...</p> : notices.length === 0 ? <p className="empty-state">No meeting notices have been prepared.</p> : (
          <div className="table-wrapper"><table><thead><tr><th>Meeting</th><th>Message preview</th><th>Recipients</th><th>Status</th><th>Prepared by</th><th>Action</th></tr></thead><tbody>
            {notices.map((item) => (
              <tr key={item.notice_id}><td><strong>{item.event_name}</strong><span className="notice-event-details">{displayValue(item.event_date)} - {item.event_location || "Location to be confirmed"}</span></td><td>{item.message}</td><td>{item.recipient_count}</td><td><span className={`notice-status status-${item.status}`}>{item.status}</span></td><td>{item.created_by}</td><td>{["draft", "partial", "failed"].includes(item.status) ? <button className="secondary-button" type="button" disabled={publishingId === item.notice_id} onClick={() => publishDraft(item)}>{publishingId === item.notice_id ? "Publishing..." : "Publish"}</button> : "Published"}</td></tr>
            ))}
          </tbody></table></div>
        )}
      </div>
    </section>
  );
}

function FarmerNotifications() {
  const [notifications, setNotifications] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const loadNotifications = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch(`${API}/farmer/notifications`, { credentials: "include" });
      const result = await response.json().catch(() => null);
      if (!response.ok) throw new Error(result?.message || "Unable to load notifications.");
      if (!Array.isArray(result)) throw new Error("Notification service returned an invalid response.");
      setNotifications(result);
    } catch (requestError) {
      setError(requestError.message || "Unable to load notifications.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    Promise.resolve().then(loadNotifications);
  }, [loadNotifications]);

  async function markAsRead(notificationId) {
    try {
      const response = await fetch(`${API}/farmer/notifications/${notificationId}/read`, {
        method: "PATCH",
        credentials: "include",
      });
      const result = await response.json().catch(() => null);
      if (!response.ok) throw new Error(result?.message || "Unable to mark the notification as read.");
      setNotifications((previous) =>
        previous.map((item) =>
          item.notification_id === notificationId
            ? { ...item, is_read: 1, read_at: new Date().toISOString() }
            : item
        )
      );
    } catch (requestError) {
      setError(requestError.message || "Unable to update the notification.");
    }
  }

  return (
    <section className="records-panel">
      <div className="section-heading">
        <div><h2>Notifications</h2><p>Meeting notices and updates sent to your farmer account.</p></div>
        <button className="secondary-button" type="button" onClick={loadNotifications} disabled={loading}>Refresh</button>
      </div>
      {error && <div className="alert error-alert" role="alert">{error}</div>}
      {loading ? (
        <p className="empty-state">Loading notifications...</p>
      ) : notifications.length === 0 ? (
        <p className="empty-state">You have no notifications.</p>
      ) : (
        <div className="notification-list">
          {notifications.map((item) => (
            <article className={`notification-card ${Number(item.is_read) === 0 ? "unread" : ""}`} key={item.notification_id}>
              <div className="notification-card-heading">
                <h3>{item.title}</h3>
                <span>{displayValue(item.created_at)}</span>
              </div>
              <p>{item.message}</p>
              {Number(item.is_read) === 0 ? (
                <button className="secondary-button" type="button" onClick={() => markAsRead(item.notification_id)}>Mark as read</button>
              ) : (
                <span className="status-label">Read</span>
              )}
            </article>
          ))}
        </div>
      )}
    </section>
  );
}

function App() {
  const [active, setActive] = useState("Dashboard");
  const [user, setUser] = useState(null);
  const [authChecking, setAuthChecking] = useState(true);
  const [loginLoading, setLoginLoading] = useState(false);
  const [loginError, setLoginError] = useState("");
  const [selectedLoginRole, setSelectedLoginRole] = useState(null);
  const [credentials, setCredentials] = useState({ username: "", password: "" });
  const [records, setRecords] = useState({});
  const [loading, setLoading] = useState(true);
  const [apiErrors, setApiErrors] = useState({});
  const [notice, setNotice] = useState("");
  const [search, setSearch] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [formData, setFormData] = useState({});
  const [editingRow, setEditingRow] = useState(null);

  useEffect(() => {
    let isMounted = true;

    fetch(`${API}/auth/me`, { credentials: "include" })
      .then(async (response) => {
        if (!response.ok) return null;
        return (await response.json()).user;
      })
      .then((authenticatedUser) => {
        if (isMounted) setUser(authenticatedUser);
      })
      .catch(() => {
        if (isMounted) setLoginError("Unable to connect to the sign-in service.");
      })
      .finally(() => {
        if (isMounted) setAuthChecking(false);
      });

    return () => {
      isMounted = false;
    };
  }, []);

  const loadRecords = useCallback(async () => {
    if (!user) return;

    const partnerSections = new Set(["Training Events", "Product Adoption"]);
    const trainerSections = new Set([
      "Farmers",
      "Trainers",
      "Training Events",
      "Attendance",
      "Product Adoption",
      "Training Topics",
    ]);
    const resources = Object.entries(configurations).filter(([name, config]) =>
      config.endpoint &&
      (user.role === "admin" ||
        (user.role === "trainer" && trainerSections.has(name)) ||
        (user.role === "partner" && partnerSections.has(name)))
    );

    const results = await Promise.allSettled(
      resources.map(async ([name, config]) => {
        const response = await fetch(`${API}/${config.endpoint}`, {
          credentials: "include",
        });

        if (!response.ok) {
          throw new Error(`${name}: HTTP ${response.status}`);
        }

        return [name, normalizeRows(await response.json())];
      })
    );

    const loaded = {};
    const errors = {};

    results.forEach((result, index) => {
      const name = resources[index][0];

      if (result.status === "fulfilled") {
        loaded[result.value[0]] = result.value[1];
      } else {
        errors[name] = true;
        loaded[name] = [];
      }
    });

    setRecords((previous) => ({ ...previous, ...loaded }));

    setApiErrors(errors);

    setLoading(false);
  }, [user]);

  useEffect(() => {
    if (user) Promise.resolve().then(loadRecords);
  }, [loadRecords, user]);

  useEffect(() => {
    if (!showForm) return;

    function handleKeyDown(event) {
      if (event.key === "Escape") {
        setShowForm(false);
        setEditingRow(null);
        setNotice("");
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [showForm]);

  const rows = records[active] || [];
  const config = configurations[active];

  const filteredRows = rows.filter((row) =>
    Object.values(row).some((value) =>
      String(value ?? "")
        .toLowerCase()
        .includes(search.toLowerCase())
    )
  );

  async function signIn(event) {
    event.preventDefault();
    if (!selectedLoginRole) {
      setLoginError("Choose your account type before signing in.");
      return;
    }

    setLoginLoading(true);
    setLoginError("");

    try {
      const response = await fetch(`${API}/auth/login`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...credentials, expectedRole: selectedLoginRole }),
      });
      const responseBody = await response.text();
      let result = {};

      if (responseBody) {
        try {
          result = JSON.parse(responseBody);
        } catch {
          if (response.ok) {
            throw new Error("Sign-in service returned an invalid response.");
          }
        }
      }

      if (!response.ok) {
        throw new Error(result.message || `Sign in failed (HTTP ${response.status}).`);
      }
      if (!result.user) {
        throw new Error("Sign-in service returned an invalid response.");
      }
      setUser(result.user);
      setCredentials({ username: "", password: "" });
      setSelectedLoginRole(null);
      setActive(result.user.role === "farmer" ? "Notifications" : "Dashboard");
    } catch (error) {
      setLoginError(error.message || "Unable to sign in.");
    } finally {
      setLoginLoading(false);
    }
  }

  async function signOut() {
    try {
      await fetch(`${API}/auth/logout`, {
        method: "POST",
        credentials: "include",
      });
    } finally {
      setUser(null);
      setRecords({});
      setActive("Dashboard");
      setShowForm(false);
    }
  }

  function openForm() {
    const initial = {};

    config.fields.forEach((field) => {
      initial[field.key] = "";
    });

    setFormData(initial);
    setEditingRow(null);
    setShowForm(true);
    setNotice("");
  }

  function openEditForm(row) {
    const values = {};

    config.fields.forEach((field) => {
      const value = row[field.key];
      values[field.key] =
        field.type === "date" && value
          ? displayValue(value).slice(0, 10)
          : value ?? "";
    });

    setFormData(values);
    setEditingRow(row);
    setShowForm(true);
    setNotice("");
  }

  async function saveRecord(event) {
    event.preventDefault();

    if (!config?.endpoint) {
      setNotice("This section is not connected to a database endpoint yet.");
      return;
    }

    try {
      const recordKeys = config.keys || [config.id];
      const endpoint = editingRow
        ? `${API}/${config.endpoint}/${recordKeys
            .map((key) => encodeURIComponent(editingRow[key]))
            .join("/")}`
        : `${API}/${config.endpoint}`;
      const response = await fetch(endpoint, {
        method: editingRow ? "PUT" : "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          Object.fromEntries(
            Object.entries(formData).map(([key, value]) => [
              key,
              value === "" ? null : value,
            ])
          )
        ),
      });

      const result = await response.json().catch(() => ({}));

      if (!response.ok) {
        throw new Error(result.message || "Could not save this record.");
      }

      setShowForm(false);
      setEditingRow(null);
      setNotice(
        editingRow ? "Record updated successfully." : "Record saved successfully."
      );
      setLoading(true);
      await loadRecords();
    } catch (error) {
      setNotice(error.message || "Unable to save the record.");
    }
  }

  async function deleteRecord(row) {
    const recordKeys = config?.keys || (config?.id ? [config.id] : []);

    if (
      !config?.endpoint ||
      recordKeys.length === 0 ||
      recordKeys.some((key) => row[key] == null)
    ) {
      setNotice("Delete is unavailable because this record has no configured ID.");
      return;
    }

    if (!window.confirm("Are you sure you want to delete this record?")) {
      return;
    }

    try {
      const response = await fetch(
        `${API}/${config.endpoint}/${recordKeys
          .map((key) => encodeURIComponent(row[key]))
          .join("/")}`,
        { method: "DELETE", credentials: "include" }
      );

      const result = await response.json().catch(() => ({}));

      if (!response.ok) {
        throw new Error(result.message || "Could not delete this record.");
      }

      setNotice("Record deleted successfully.");
      setLoading(true);
      await loadRecords();
    } catch (error) {
      setNotice(error.message || "Unable to delete the record.");
    }
  }

  const stats = [
    { label: "Farmers", value: (records.Farmers || []).length, icon: "♙", section: "Farmers" },
    { label: "Trainers", value: (records.Trainers || []).length, icon: "♧", section: "Trainers" },
    { label: "Training Events", value: (records["Training Events"] || []).length, icon: "▣", section: "Training Events" },
    { label: "Attendance", value: (records.Attendance || []).length, icon: "✓", section: "Attendance" },
    { label: "Product Adoption", value: (records["Product Adoption"] || []).length, icon: "↗", section: "Product Adoption" },
    { label: "Expenses", value: (records.Expenses || []).length, icon: "$", section: "Expenses" },
    { label: "Training Topics", value: (records["Training Topics"] || []).length, icon: "≡", section: "Training Topics" },
  ];

  const roleSections = {
    admin: sections.map((section) => section.name),
    trainer: [
      "Dashboard",
      "Farmers",
      "Trainers",
      "Training Events",
      "Meeting Notices",
      "Attendance",
      "Product Adoption",
      "Training Topics",
    ],
    partner: ["Training Events", "Product Adoption"],
    farmer: ["Notifications"],
  };
  const visibleSections = sections.filter((section) =>
    roleSections[user?.role]?.includes(section.name)
  );
  const canCreate = user?.role === "admin" || (
    user?.role === "trainer" &&
    ["Farmers", "Training Events", "Attendance", "Product Adoption"].includes(active)
  );
  const visibleStats = stats.filter((stat) =>
    roleSections[user?.role]?.includes(stat.section)
  );
  const roleLabel = {
    admin: "Central operations",
    trainer: "Field veterinarian / trainer",
    partner: "Agrovet partner",
    farmer: "Registered farmer",
  }[user?.role];

  if (authChecking) {
    return <main className="auth-loading">Checking your session...</main>;
  }

  if (!user) {
    const selectedRole = loginRoles.find(({ role }) => role === selectedLoginRole);

    return (
      <main className="login-page">
        <form className="login-panel" onSubmit={signIn}>
          <img
            className="login-logo"
            src="/assets/livestock-logo.svg"
            alt="Atlantis Life Science, for a better life"
          />
          <span className="eyebrow">AGRICULTURE TRAINING SYSTEM</span>
          {!selectedRole ? (
            <>
              <h1>Choose your workspace</h1>
              <p className="login-description">Select the role that matches your account.</p>
              {loginError && <div className="alert error-alert">{loginError}</div>}
              <div className="login-role-list">
                {loginRoles.map(({ role, title, description }) => (
                  <button
                    className="login-role-card"
                    key={role}
                    type="button"
                    onClick={() => {
                      setSelectedLoginRole(role);
                      setCredentials((previous) => ({ ...previous, password: "" }));
                      setLoginError("");
                    }}
                  >
                    <span className={`login-role-badge role-${role}`}>
                      {role === "admin" ? "A" : role === "trainer" ? "T" : role === "farmer" ? "F" : "P"}
                    </span>
                    <span className="login-role-copy">
                      <strong>{title}</strong>
                      <span>{description}</span>
                    </span>
                    <span className="login-role-arrow" aria-hidden="true">→</span>
                  </button>
                ))}
              </div>
            </>
          ) : (
            <>
              <button
                className="login-back-button"
                type="button"
                onClick={() => {
                  setSelectedLoginRole(null);
                  setLoginError("");
                }}
              >
                ← Change workspace
              </button>
              <h1>{selectedRole.title} sign in</h1>
              <p className="login-description">{selectedRole.description}</p>

              {loginError && <div className="alert error-alert">{loginError}</div>}

              <label className="login-field">
                Username
                <input
                  autoComplete="username"
                  required
                  value={credentials.username}
                  onChange={(event) =>
                    setCredentials((previous) => ({
                      ...previous,
                      username: event.target.value,
                    }))
                  }
                />
              </label>
              <label className="login-field">
                Password
                <input
                  type="password"
                  autoComplete="current-password"
                  required
                  value={credentials.password}
                  onChange={(event) =>
                    setCredentials((previous) => ({
                      ...previous,
                      password: event.target.value,
                    }))
                  }
                />
              </label>
              <button className="primary-button login-submit" type="submit" disabled={loginLoading}>
                {loginLoading ? "Signing in..." : `Sign in as ${selectedRole.title}`}
              </button>
            </>
          )}
        </form>
      </main>
    );
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <img className="brand-logo" src="/assets/livestock-logo.svg" alt="Atlantis Life Science, for a better life" />
        </div>

        <p className="sidebar-heading">MAIN MENU</p>

        <nav className="navigation">
          {visibleSections.map((section) => (
            <button
              key={section.name}
              type="button"
              className={`nav-item ${active === section.name ? "active" : ""}`}
              onClick={() => {
                setActive(section.name);
                setSearch("");
                setShowForm(false);
                setNotice("");
              }}
            >
              <span className="nav-icon">{section.icon}</span>
              <span>{section.name}</span>
              {active === section.name && <span className="nav-arrow">›</span>}
            </button>
          ))}
        </nav>

        <div className="sidebar-footer">
          <strong>Atlantis Life</strong>
          <p>Agriculture Training System</p>
        </div>
      </aside>

      <main className="main-content">
        <header className="topbar">
          <div>
            <p className="breadcrumb">Workspace / {active}</p>
            <h1>{active}</h1>
          </div>

          <div className="profile">
            <div className="avatar">{user.username.slice(0, 1).toUpperCase()}</div>
            <div className="profile-details">
              <strong>{user.username}</strong>
              <p>{roleLabel}</p>
            </div>
            <span className={`role-chip role-${user.role}`}>{user.role}</span>
            <button className="secondary-button logout-button" type="button" onClick={signOut}>
              Sign out
            </button>
          </div>
        </header>

        {active === "User Accounts" ? (
          <UserAccounts />
        ) : active === "Meeting Notices" ? (
          <MeetingNotices
            events={records["Training Events"] || []}
            farmers={records.Farmers || []}
          />
        ) : active === "Notifications" ? (
          <FarmerNotifications />
        ) : active === "Dashboard" ? (
          <section className="dashboard">
            <div className="welcome-panel">
              <div>
                <span className="eyebrow">
                  {user.role === "trainer" ? "TRAINER FIELD WORKSPACE" : "LIVESTOCK MANAGEMENT"}
                </span>
                <h2>
                  {user.role === "trainer"
                    ? "Plan training and support farmers in your field"
                    : "Field training, connected to farmer outcomes"}
                </h2>
                <p>
                  {user.role === "trainer"
                    ? "Record farmer visits, organize training events, capture attendance, and follow product adoption."
                    : "Coordinate regional training, capture farmer attendance and local animal-health needs, and track product adoption from one connected operations hub."}
                </p>
                <button
                  className="primary-button"
                  type="button"
                  onClick={() =>
                    setActive(user.role === "partner" || user.role === "trainer"
                      ? "Training Events"
                      : "Farmers")
                  }
                >
                  {user.role === "admin" ? "View Farmers" : "View Training Events"} <span>→</span>
                </button>
                {user.role === "trainer" && (
                  <button
                    className="secondary-button dashboard-notice-button"
                    type="button"
                    onClick={() => setActive("Meeting Notices")}
                  >
                    Write & send farmer notice
                  </button>
                )}
              </div>
              <div className="welcome-icon">🐄</div>
            </div>

            <div className="section-heading">
              <div>
                <h2>Overview</h2>
                <p>A quick summary of your training activities.</p>
              </div>
              <span className="status-label">LIVE DATABASE</span>
            </div>

            {Object.keys(apiErrors).length > 0 && (
              <div className="alert error-alert">
                {Object.keys(apiErrors).join(", ")} could not be loaded. Check
                that your backend has these API routes.
              </div>
            )}

            <div className="stats-grid">
              {visibleStats.map((stat) => (
                <button
                  className="stat-card"
                  key={stat.label}
                  type="button"
                  onClick={() => setActive(stat.section)}
                  aria-label={`${stat.label}: ${stat.value} records. Open ${stat.section}.`}
                >
                  <div className="stat-top">
                    <span>{stat.label}</span>
                    <span className="stat-icon">{stat.icon}</span>
                  </div>
                  <strong className="stat-value">
                    {loading ? "..." : stat.value}
                  </strong>
                  <span className="stat-caption">Records in the database</span>
                </button>
              ))}
            </div>

            {user.role !== "partner" && <div className="recent-panel">
              <div className="section-heading">
                <div>
                  <h2>Recent Farmers</h2>
                  <p>Farmers retrieved from your database.</p>
                </div>
                <button
                  className="secondary-button"
                  type="button"
                  onClick={() => setActive("Farmers")}
                >
                  View all
                </button>
              </div>

              {(records.Farmers || []).length === 0 ? (
                <p className="empty-state">
                  {loading
                    ? "Loading farmers..."
                    : "No farmer records available."}
                </p>
              ) : (
                <div className="table-wrapper">
                  <table>
                    <thead>
                      <tr>
                        <th>Farmer ID</th>
                        <th>Full name</th>
                        <th>Email</th>
                        <th>Location</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(records.Farmers || []).slice(0, 5).map((farmer, index) => (
                        <tr key={farmer.farmers_id ?? index}>
                          <td>{displayValue(farmer.farmers_id)}</td>
                          <td>{displayValue(farmer.full_name)}</td>
                          <td>{displayValue(farmer.farmers_email)}</td>
                          <td>{displayValue(farmer.farmers_lacation)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>}
          </section>
        ) : (
          <section className="records-panel">
            <div className="section-heading">
              <div>
                <h2>{active} Management</h2>
                <p>View and manage your {active.toLowerCase()} records.</p>
              </div>

              {canCreate && (
                <button
                  className="primary-button"
                  type="button"
                  onClick={openForm}
                >
                  + Add Record
                </button>
              )}
            </div>

            {notice && !showForm && <div className="alert">{notice}</div>}
            {apiErrors[active] && (
              <div className="alert error-alert">
                {active} could not be loaded. Check that your backend has this
                API route.
              </div>
            )}

            {showForm && (
              <div
                className="modal-backdrop"
                onMouseDown={(event) => {
                  if (event.target === event.currentTarget) {
                    setShowForm(false);
                    setEditingRow(null);
                    setNotice("");
                  }
                }}
              >
                <form
                  className="modal record-form"
                  role="dialog"
                  aria-modal="true"
                  aria-labelledby="record-form-title"
                  onSubmit={saveRecord}
                >
                  <div className="modal-heading">
                    <div>
                      <span className="eyebrow">
                        {editingRow ? "UPDATE RECORD" : "NEW RECORD"}
                      </span>
                      <h2 id="record-form-title">
                        {editingRow ? "Edit" : "Add"} {active} Record
                      </h2>
                      <p>Enter the details for this {active.toLowerCase()} record.</p>
                    </div>
                    <button
                      className="close-button"
                      type="button"
                      aria-label="Close form"
                      onClick={() => {
                        setShowForm(false);
                        setEditingRow(null);
                        setNotice("");
                      }}
                    >
                      ×
                    </button>
                  </div>

                  {notice && <div className="alert error-alert">{notice}</div>}

                  <div className="form-grid">
                    {config.fields
                      .filter((field) => !(config.id === field.key && !editingRow))
                      .map((field) => (
                      <label key={field.key}>
                        {field.label}
                        {field.type === "select" ? (
                          <select
                            value={formData[field.key] ?? ""}
                            required={field.required || false}
                            disabled={Boolean(
                              editingRow &&
                                (config.keys || [config.id]).includes(field.key)
                            )}
                            onChange={(event) =>
                              setFormData((previous) => ({
                                ...previous,
                                [field.key]: event.target.value,
                              }))
                            }
                          >
                            <option value="">Select {field.label.toLowerCase()}</option>
                            {(records[field.optionsFrom] || []).map((option) => (
                              <option
                                key={option[field.optionKey]}
                                value={option[field.optionKey]}
                              >
                                {option[field.optionLabel] || field.label} (#{option[field.optionKey]})
                              </option>
                            ))}
                          </select>
                        ) : (
                          <input
                            type={field.type || "text"}
                            value={formData[field.key] ?? ""}
                            required={field.required || false}
                            disabled={Boolean(
                              editingRow &&
                                (config.keys || [config.id]).includes(field.key)
                            )}
                            onChange={(event) =>
                              setFormData((previous) => ({
                                ...previous,
                                [field.key]: event.target.value,
                              }))
                            }
                          />
                        )}
                      </label>
                      ))}
                  </div>

                  <div className="modal-actions">
                    <button
                      className="secondary-button"
                      type="button"
                      onClick={() => {
                        setShowForm(false);
                        setEditingRow(null);
                        setNotice("");
                      }}
                    >
                      Cancel
                    </button>
                    <button className="primary-button" type="submit">
                      {editingRow ? "Save Changes" : "Save Record"}
                    </button>
                  </div>
                </form>
              </div>
            )}

            <div className="table-toolbar">
              <input
                type="search"
                placeholder={`Search ${active.toLowerCase()}...`}
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
              <button
                className="secondary-button"
                type="button"
                onClick={() => {
                  setLoading(true);
                  setApiErrors({});
                  loadRecords();
                }}
              >
                ↻ Refresh
              </button>
            </div>

            {loading ? (
              <div className="empty-state">Loading records...</div>
            ) : (
              <div className="table-wrapper">
                <table>
                  <thead>
                    <tr>
                      {rows.length > 0 &&
                        Object.keys(rows[0]).map((key) => (
                          <th key={key}>
                            {config.fields.find((field) => field.key === key)?.label ||
                              key
                                .replaceAll("_", " ")
                                .replace(/\b\w/g, (letter) => letter.toUpperCase())}
                          </th>
                        ))}
                      {rows.length > 0 && user.role === "admin" && (config?.id || config?.keys) && (
                        <th>Actions</th>
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {filteredRows.map((row, index) => (
                      <tr key={row[config?.id] ?? index}>
                        {Object.keys(rows[0] || {}).map((key) => (
                          <td key={key}>{displayValue(row[key])}</td>
                        ))}
                        {user.role === "admin" && (config?.id || config?.keys) && (
                          <td>
                            <div className="row-actions">
                              <button
                                className="secondary-button"
                                type="button"
                                onClick={() => openEditForm(row)}
                              >
                                Edit
                              </button>
                              <button
                                className="secondary-button"
                                type="button"
                                onClick={() => deleteRecord(row)}
                              >
                                Delete
                              </button>
                            </div>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>

                {filteredRows.length === 0 && (
                  <div className="empty-state">
                    {search
                      ? "No records match your search."
                      : "No records found."}
                  </div>
                )}
              </div>
            )}
          </section>
        )}
      </main>
    </div>
  );
}

export default App;
