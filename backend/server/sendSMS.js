const path = require("node:path");
require("dotenv").config({ path: path.resolve(__dirname, "..", ".env") });

function normalizePhoneNumber(value) {
  if (typeof value !== "string") return "";

  const phone = value.trim().replace(/[\s()-]/g, "");
  if (!phone) return "";

  if (/^0[1-9]\d{8,9}$/.test(phone)) {
    return `+254${phone.slice(1)}`;
  }
  if (/^\+?[1-9]\d{7,14}$/.test(phone)) {
    return phone.startsWith("+") ? phone : `+${phone}`;
  }
  return "";
}

function getConfiguration() {
  const apiKey = process.env.AT_API_KEY?.trim();
  const username = process.env.AT_USERNAME?.trim();
  if (!apiKey || !username) {
    return {
      configured: false,
      message: "Africa's Talking API key and username are missing. Set AT_API_KEY and AT_USERNAME in the backend environment.",
    };
  }
  return { configured: true, message: "" };
}

async function sendSMS(to, body) {
  const configuration = getConfiguration();
  if (!configuration.configured) {
    throw new Error(configuration.message);
  }

  const phone = normalizePhoneNumber(to);
  if (!phone) {
    throw new Error("Recipient must be a phone number in international format, such as +254712345678.");
  }
  if (!body.trim()) {
    throw new Error("SMS message cannot be empty.");
  }

  const form = new URLSearchParams({
    username: process.env.AT_USERNAME.trim(),
    to: phone,
    message: body,
  });
  const senderId = process.env.AT_SENDER_ID?.trim();
  if (senderId) {
    form.set("from", senderId);
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    const response = await fetch("https://api.africastalking.com/version1/messaging", {
      method: "POST",
      headers: {
        apiKey: process.env.AT_API_KEY.trim(),
        Accept: "application/json",
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: form,
      signal: controller.signal,
    });

    let result;
    try {
      result = await response.json();
    } catch {
      if (!response.ok) {
        throw new Error(`Africa's Talking rejected the SMS (HTTP ${response.status}).`);
      }
      throw new Error("Africa's Talking returned an invalid response.");
    }

    if (!response.ok) {
      const detail = result?.SMSMessageData?.Message || result?.message;
      throw new Error(
        detail
          ? `Africa's Talking rejected the SMS (HTTP ${response.status}): ${detail}`
          : `Africa's Talking rejected the SMS (HTTP ${response.status}).`
      );
    }

    const recipient = result?.SMSMessageData?.Recipients?.[0];
    if (!recipient || recipient.statusCode !== 101 || typeof recipient.messageId !== "string") {
      throw new Error(
        recipient?.status
          ? `Africa's Talking could not accept the SMS: ${recipient.status}`
          : "Africa's Talking returned an invalid response."
      );
    }
    return recipient.messageId;
  } finally {
    clearTimeout(timeout);
  }
}

if (require.main === module) {
  const [, , to, ...messageParts] = process.argv;
  const body = messageParts.join(" ");
  if (!to || !body) {
    console.error('Usage: node backend/server/sendSMS.js "+254712345678" "Your test message"');
    process.exitCode = 1;
  } else {
    sendSMS(to, body)
      .then((messageId) => {
        console.log(`Africa's Talking accepted the SMS request (${messageId}).`);
      })
      .catch((error) => {
        console.error(`Unable to send SMS: ${error.message}`);
        process.exitCode = 1;
      });
  }
}

module.exports = sendSMS;
module.exports.configuration = getConfiguration;
module.exports.normalizePhoneNumber = normalizePhoneNumber;
