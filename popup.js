const PROFILE_URL = "https://www.aichemist.app/lab/my-profile";

const titleInput   = document.getElementById("titleInput");
const contentInput = document.getElementById("contentInput");
const charCount    = document.getElementById("charCount");
const grabBtn      = document.getElementById("grabBtn");
const sendBtn      = document.getElementById("sendBtn");
const statusMsg    = document.getElementById("statusMsg");

// ── On open: auto-grab selected text from current tab ────────────────────────

(async () => {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const blocked = !tab?.url || tab.url.startsWith("chrome://") || tab.url.startsWith("chrome-extension://");
    if (!blocked) {
      const [{ result }] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: () => window.getSelection().toString().trim(),
      });
      if (result) {
        contentInput.value = result;
        charCount.textContent = result.length.toLocaleString();
        updateSendBtn();
      }
    }
  } catch (_) {}

  // Also check if a context-menu capture is waiting
  chrome.storage.local.get(["capturedText"], ({ capturedText }) => {
    if (capturedText) {
      contentInput.value = capturedText;
      charCount.textContent = capturedText.length.toLocaleString();
      chrome.storage.local.remove("capturedText");
      updateSendBtn();
    }
  });
})();

// ── Grab selected text on demand ─────────────────────────────────────────────

grabBtn.addEventListener("click", async () => {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.url || tab.url.startsWith("chrome://")) {
      showStatus("Go to a webpage first, then click Grab.", "error");
      return;
    }
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => window.getSelection().toString().trim(),
    });
    if (result) {
      contentInput.value = result;
      charCount.textContent = result.length.toLocaleString();
      updateSendBtn();
      showStatus("Text grabbed!", "success");
    } else {
      showStatus("Nothing selected — highlight text on the page first.", "error");
    }
  } catch (e) {
    showStatus("Cannot access this page.", "error");
  }
});

// ── Live updates ──────────────────────────────────────────────────────────────

contentInput.addEventListener("input", () => {
  charCount.textContent = contentInput.value.length.toLocaleString();
  updateSendBtn();
});

titleInput.addEventListener("input", updateSendBtn);

function updateSendBtn() {
  sendBtn.disabled = !contentInput.value.trim();
}

// ── Send to Idea Bank ─────────────────────────────────────────────────────────

sendBtn.addEventListener("click", async () => {
  const title   = titleInput.value.trim();
  const content = contentInput.value.trim();
  if (!content) return;

  showStatus("Opening profile…", "working");
  sendBtn.disabled = true;

  // Find or open the profile tab — try exact URL first, then any aichemist tab
  let [tab] = await chrome.tabs.query({ url: "https://www.aichemist.app/lab/my-profile*" });
  if (!tab) {
    [tab] = await chrome.tabs.query({ url: "https://www.aichemist.app/*" });
  }

  if (!tab) {
    // Open the profile page in the background (don't steal focus — keeps popup open)
    tab = await chrome.tabs.create({ url: PROFILE_URL, active: false });
    await waitForTabLoad(tab.id);
    await delay(3000); // let React hydrate
  }
  // NOTE: do NOT call chrome.windows.update here — focusing another window
  // closes the popup before we can show the result.

  showStatus("Running… keep this popup open.", "working");

  try {
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: fillIdeaBank,
      args: [title, content],
    });

    if (result.success) {
      showStatus(result.message, "success");
      // Bring the tab into view so the user can confirm the saved entry
      await chrome.tabs.update(tab.id, { active: true });
      await chrome.windows.update(tab.windowId, { focused: true });
    } else {
      // Show the full diagnostic log in the popup
      showStatus(result.message, "error");
    }
  } catch (e) {
    showStatus("Script error: " + e.message, "error");
  }

  sendBtn.disabled = false;
});

// ── Helpers ───────────────────────────────────────────────────────────────────

function delay(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function waitForTabLoad(tabId) {
  return new Promise((resolve) => {
    function listener(id, changeInfo) {
      if (id === tabId && changeInfo.status === "complete") {
        chrome.tabs.onUpdated.removeListener(listener);
        resolve();
      }
    }
    chrome.tabs.onUpdated.addListener(listener);
  });
}

function showStatus(msg, type = "info") {
  statusMsg.textContent = msg;
  statusMsg.className = `status ${type}`;
  if (type === "error") {
    // Errors stay until dismissed so you can read the diagnostic log
    // (click anywhere in the status to dismiss)
    statusMsg.title = "Click to dismiss";
    statusMsg.onclick = () => { statusMsg.className = "status hidden"; };
  } else if (type !== "working") {
    setTimeout(() => { statusMsg.className = "status hidden"; }, 6000);
  }
}

// ── Injected into the AIchemist profile page ──────────────────────────────────

function fillIdeaBank(title, content) {
  function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

  // Poll until condition() is true or timeout (ms) elapses
  async function waitUntil(condition, timeout = 3000) {
    const interval = 100;
    for (let elapsed = 0; elapsed < timeout; elapsed += interval) {
      if (condition()) return true;
      await sleep(interval);
    }
    return false;
  }

  // Set a value on an input/textarea in a React-friendly way
  function setText(el, text) {
    el.focus();
    const proto = el.tagName === "TEXTAREA"
      ? window.HTMLTextAreaElement.prototype
      : window.HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
    if (setter) setter.call(el, text);
    else el.value = text;
    el.dispatchEvent(new Event("input",  { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    el.dispatchEvent(new KeyboardEvent("keydown", { key: "a", bubbles: true }));
    el.dispatchEvent(new KeyboardEvent("keyup",   { key: "a", bubbles: true }));
  }

  function getButtons() { return [...document.querySelectorAll("button")]; }
  function btnByExact(text) { return getButtons().find((b) => b.textContent.trim() === text); }
  function click(el) { el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })); }

  return (async () => {
    const log = [];

    // ── Step 1: Enter edit mode ──────────────────────────────────────────────
    let inEditMode = !!btnByExact("Save");
    log.push(`inEditMode=${inEditMode}`);

    if (!inEditMode) {
      const editBtn =
        btnByExact("Edit Profile") ||
        getButtons().find((b) => /^edit/i.test(b.textContent.trim()));

      if (!editBtn) {
        const found = getButtons().map((b) => `"${b.textContent.trim()}"`).slice(0, 10).join(", ");
        return { success: false, message: `Edit Profile button not found. Buttons on page: ${found}` };
      }

      log.push(`clicking "${editBtn.textContent.trim()}"`);
      click(editBtn);

      // Wait up to 4s for "Save" to appear
      const appeared = await waitUntil(() => !!btnByExact("Save"), 4000);
      log.push(`saveAppeared=${appeared}`);
      if (!appeared) {
        return { success: false, message: `Clicked Edit but Save never appeared. Log: ${log.join(" | ")}` };
      }
    }

    // ── Step 2: Find the Idea Bank section ──────────────────────────────────
    const btns = getButtons();
    const ideaBankIdx = btns.findIndex((b) => b.textContent.trim() === "Idea Bank");
    log.push(`ideaBankIdx=${ideaBankIdx}`);

    if (ideaBankIdx === -1) {
      const found = btns.map((b) => `"${b.textContent.trim()}"`).slice(0, 15).join(", ");
      return { success: false, message: `Idea Bank section not found. Buttons: ${found}` };
    }

    // ── Step 3: Click "Add Example" inside the Idea Bank section ────────────
    const addExBtn = btns.slice(ideaBankIdx + 1).find((b) => b.textContent.trim() === "Add Example");
    log.push(`addExBtn=${!!addExBtn}`);

    if (!addExBtn) {
      const afterIdeaBank = btns.slice(ideaBankIdx + 1).map((b) => `"${b.textContent.trim()}"`).slice(0, 8).join(", ");
      return { success: false, message: `Add Example not found after Idea Bank. Buttons after it: ${afterIdeaBank}` };
    }

    // Snapshot existing name-inputs and textareas BEFORE clicking
    const existingNameInputs = new Set(document.querySelectorAll("input[placeholder$=' Name']"));
    const existingTextareas  = new Set(document.querySelectorAll("textarea.custom-scroll"));
    log.push(`existing nameInputs=${existingNameInputs.size}, textareas=${existingTextareas.size}`);

    addExBtn.scrollIntoView({ block: "center" });
    click(addExBtn);

    // ── Step 4: Wait for NEW fields to appear (poll up to 4s) ───────────────
    let titleEl = null;
    let contentEl = null;

    const fieldsAppeared = await waitUntil(() => {
      const newNameInputs = [...document.querySelectorAll("input[placeholder$=' Name']")]
        .filter((el) => !existingNameInputs.has(el));
      const newTextareas = [...document.querySelectorAll("textarea.custom-scroll")]
        .filter((el) => !existingTextareas.has(el));
      if (newNameInputs.length > 0 || newTextareas.length > 0) {
        titleEl   = newNameInputs[0] || null;
        contentEl = newTextareas[0]  || null;
        return true;
      }
      return false;
    }, 4000);

    log.push(`fieldsAppeared=${fieldsAppeared}, titleEl=${!!titleEl}, contentEl=${!!contentEl}`);

    if (!fieldsAppeared) {
      return { success: false, message: `New fields never appeared after clicking Add Example. Log: ${log.join(" | ")}` };
    }

    // ── Step 5: Fill the fields ──────────────────────────────────────────────
    if (title && titleEl) {
      titleEl.scrollIntoView({ block: "center" });
      setText(titleEl, title);
      await sleep(200);
    }

    if (content && contentEl) {
      contentEl.scrollIntoView({ block: "center" });
      setText(contentEl, content);
      await sleep(200);
    }

    // ── Step 6: Click Save ───────────────────────────────────────────────────
    // Wait briefly so React can flush the state updates before we save
    await sleep(400);
    const saveBtn = btnByExact("Save");
    if (saveBtn) {
      click(saveBtn);
      // Wait up to 3s for Save to disappear (confirming the save went through)
      await waitUntil(() => !btnByExact("Save"), 3000);
      log.push("saved=true");
    } else {
      log.push("saveBtn not found");
    }

    return {
      success: true,
      message: title
        ? `"${title}" saved to Idea Bank!`
        : "Content saved to Idea Bank!",
    };
  })();
}
