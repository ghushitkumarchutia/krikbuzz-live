import { local as test } from "./local-browser.ts";
import { expect } from "@playwright/test";
import { registration } from "../support.ts";

test("B3 record, stop, review, edit, submit, cancel and deny microphone", async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== "chromium", "Chromium media test device");
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const ac = new AudioContext();
      await ac.resume();
      const output = ac.createMediaStreamDestination();
      if (!document.body.hasAttribute("data-silence")) {
        const tone = ac.createOscillator();
        tone.connect(output);
        tone.start();
      }
      const track = output.stream.getAudioTracks()[0]!;
      const close = track.stop.bind(track);
      track.stop = () => {
        close();
        document.body.dataset.track = track.readyState;
        void ac.close();
      };
      document.body.dataset.track = track.readyState;
      return output.stream;
    };
  });
  let uploads = 0,
    questions = 0;
  await page.route("**/demo/voice", async (route) => {
    expect(route.request().headers()["content-type"]).toMatch(
      /^audio\/(webm|mp4)/,
    );
    expect(route.request().postDataBuffer()!.length).toBeGreaterThan(32);
    uploads++;
    await route.fulfill({ json: { transcript: "What is the score?" } });
  });
  await page.route("**/demo/ask", async (route) => {
    expect(route.request().postDataJSON()).toEqual({
      question: "What is the current score?",
    });
    questions++;
    await route.fulfill({ json: { answer: "Reviewed question received." } });
  });
  await page.goto("/");
  await expect(
    page.getByRole("region", { name: "Live scoreboard" }),
  ).toContainText("● Live");
  await page
    .getByRole("button", { name: "Create account", exact: true })
    .click();
  const dialog = page.getByRole("dialog");

  const fan = registration();
  await dialog.getByLabel("Display name").fill(fan.name);
  await dialog.getByLabel("Email address").fill(fan.email);
  await dialog.getByLabel("Password", { exact: true }).fill(fan.password);
  await dialog
    .getByRole("button", { name: "Create account", exact: true })
    .last()
    .click();
  await expect(dialog).toContainText("Signed in as a fan.");
  await page.keyboard.press("Escape");
  const nav = page.getByRole("navigation", { name: "Match sections" });
  if (await nav.isVisible())
    await nav.getByRole("button", { name: "Ask", exact: true }).click();
  const record = page.getByRole("button", { name: "Record question" });
  await record.click();
  await expect(page.getByText("Recording · 1 / 12 s")).toBeVisible();
  await page.getByRole("button", { name: "Stop recording" }).click();
  const draft = page.getByLabel("Your question");
  await expect(draft).toHaveValue("What is the score?");
  expect(questions).toBe(0);
  await draft.fill("What is the current score?");
  await page.getByRole("button", { name: "Ask the match" }).click();
  await expect(page.getByText("Reviewed question received.")).toBeVisible();
  expect(questions).toBe(1);
  await record.click();
  await expect(
    page.getByRole("button", { name: "Stop recording" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Cancel voice" }).click();
  await expect(page.locator("body")).toHaveAttribute("data-track", "ended");
  await page.evaluate(() => document.body.setAttribute("data-silence", ""));
  await record.click();
  await expect(page.getByText("Recording · 1 / 12 s")).toBeVisible();
  await page.getByRole("button", { name: "Stop recording" }).click();
  await expect(page.getByText(/No speech detected/)).toBeVisible();
  expect(uploads).toBe(1);
  await page.evaluate(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      throw new DOMException("Denied", "NotAllowedError");
    };
  });
  await record.click();
  await expect(page.getByText(/Microphone unavailable/)).toBeVisible();
  await expect(draft).toBeEditable();
});
