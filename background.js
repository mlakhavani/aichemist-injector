// Create right-click "Send to AIchemist" context menu
chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: "send-to-aichemist",
    title: 'Send to AIchemist Idea Bank: "%s"',
    contexts: ["selection"],
  });
});

// Save selected text so the popup picks it up on next open
chrome.contextMenus.onClicked.addListener((info) => {
  if (info.menuItemId === "send-to-aichemist" && info.selectionText) {
    chrome.storage.local.set({ capturedText: info.selectionText.trim() });
  }
});
