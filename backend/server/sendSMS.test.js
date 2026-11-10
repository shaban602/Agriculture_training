const assert = require("node:assert/strict");
const { afterEach, beforeEach, test } = require("node:test");
const sendSMS = require("./sendSMS");

const environmentKeys = ["AT_API_KEY", "AT_USERNAME", "AT_SENDER_ID"];
const originalEnvironment = {};
let originalFetch;

beforeEach(() => {
  for (const key of environmentKeys) {
    originalEnvironment[key] = process.env[key];
  }
  originalFetch = global.fetch;
  process.env.AT_API_KEY = "test-api-key";
  process.env.AT_USERNAME = "sandbox";
  process.env.AT_SENDER_ID = "";
});

afterEach(() => {
  for (const key of environmentKeys) {
    if (originalEnvironment[key] === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = originalEnvironment[key];
    }
  }
  global.fetch = originalFetch;
});

test("reports the required Africa's Talking configuration", () => {
  process.env.AT_API_KEY = " ";
  assert.equal(sendSMS.configuration().configured, false);
});

test("sends a form-encoded SMS and returns the provider message ID", async () => {
  let request;
  global.fetch = async (url, options) => {
    request = { url, options };
    return {
      ok: true,
      status: 201,
      json: async () => ({
        SMSMessageData: {
          Recipients: [{ statusCode: 101, status: "Success", messageId: "AT-test-id" }],
        },
      }),
    };
  };
  process.env.AT_SENDER_ID = "Training";

  const messageId = await sendSMS("+254712345678", "Training starts tomorrow.");

  assert.equal(messageId, "AT-test-id");
  assert.equal(request.url, "https://api.africastalking.com/version1/messaging");
  assert.equal(request.options.method, "POST");
  assert.equal(request.options.headers.apiKey, "test-api-key");
  assert.deepEqual(Object.fromEntries(request.options.body), {
    username: "sandbox",
    to: "+254712345678",
    message: "Training starts tomorrow.",
    from: "Training",
  });
});

test("does not treat a provider-rejected recipient as sent", async () => {
  global.fetch = async () => ({
    ok: true,
    status: 201,
    json: async () => ({
      SMSMessageData: {
        Recipients: [{ statusCode: 402, status: "Invalid Sender Id", messageId: "" }],
      },
    }),
  });

  await assert.rejects(
    sendSMS("+254712345678", "Training starts tomorrow."),
    /Africa's Talking could not accept the SMS: Invalid Sender Id/
  );
});
