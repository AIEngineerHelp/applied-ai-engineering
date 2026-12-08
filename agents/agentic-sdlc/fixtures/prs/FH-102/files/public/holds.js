// Holds: place a product on hold for a customer and show the customer's holds with their notes.
const form = document.getElementById("hold-form");
const list = document.getElementById("hold-list");

function renderHolds(holds) {
  list.innerHTML = holds
    .map((hold) => `<li><strong>${hold.sku}</strong> held for ${hold.holdDays} days<p class="note">${hold.note}</p></li>`)
    .join("");
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const data = Object.fromEntries(new FormData(form));
  const response = await fetch("/api/holds", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
  if (!response.ok) return;
  const holds = await fetch(`/api/holds?email=${encodeURIComponent(data.customerEmail)}`).then((r) => r.json());
  renderHolds(holds.holds);
});
