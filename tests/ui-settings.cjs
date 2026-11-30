async function openSettings(w, section) {
  if (!(await w.locator(".settings-dialog").isVisible()))
    await w.getByRole("button", { name: "设置", exact: true }).click();
  await w.getByRole("button", { name: section, exact: true }).click();
}
async function closeSettings(w) {
  await w.getByRole("button", { name: "关闭设置", exact: true }).click();
}
module.exports = { openSettings, closeSettings };
