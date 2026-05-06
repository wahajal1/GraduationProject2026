// script.js

let submissions = [];
let selectedIds = new Set();
let currentFilter = "all"; // all | pending | accepted | rejected
let newStatusForBulk = "";

// DOM elements
let submissionsContainer = null;
let statsPendingEl = null;
let statsAcceptedEl = null;
let statsRejectedEl = null;
let statsTotalEl = null;

let formAdd = null;
let inputPosition = null;
let inputCompany = null;
let inputDate = null;
let inputCompanyPhone = null;
let textareaDescription = null;
let inputVideoUrl = null;

let selectBulkStatus = null;
let btnApplyBulk = null;

let tabAll = null;
let tabPending = null;
let tabAccepted = null;
let tabRejected = null;

// Helpers

function showToast(message, type = "success") {
  // بسيطة الآن، تقدرين تستبدلينها بـ div شيك لاحقاً
  if (type === "error") {
    console.error(message);
  } else {
    console.log(message);
  }
  alert(message);
}

function filterSubmissions() {
  if (currentFilter === "all") return submissions;
  return submissions.filter((s) => s.status === currentFilter);
}

function formatStatusArabic(status) {
  switch (status) {
    case "pending":
      return "قيد المراجعة";
    case "accepted":
      return "مقبول";
    case "rejected":
      return "مرفوض";
    default:
      return status;
  }
}

// Render

function renderStats() {
  const pendingCount = submissions.filter((s) => s.status === "pending").length;
  const acceptedCount = submissions.filter((s) => s.status === "accepted").length;
  const rejectedCount = submissions.filter((s) => s.status === "rejected").length;
  const totalCount = submissions.length;

  if (statsPendingEl) statsPendingEl.textContent = String(pendingCount);
  if (statsAcceptedEl) statsAcceptedEl.textContent = String(acceptedCount);
  if (statsRejectedEl) statsRejectedEl.textContent = String(rejectedCount);
  if (statsTotalEl) statsTotalEl.textContent = String(totalCount);
}

function renderSubmissionsList() {
  if (!submissionsContainer) return;

  const filtered = filterSubmissions();
  submissionsContainer.innerHTML = "";

  if (filtered.length === 0) {
    submissionsContainer.innerHTML =
      '<p class="text-gray-500 text-center mt-4">لا توجد تقديمات في هذه الحالة حتى الآن.</p>';
    return;
  }

  filtered.forEach((submission) => {
    const card = document.createElement("div");
    card.className = "submission-card";

    const isSelected = selectedIds.has(submission.id);

    card.innerHTML = `
      <input 
        type="checkbox" 
        class="submission-select-checkbox" 
        data-id="${submission.id}"
        ${isSelected ? "checked" : ""}
      />

      <div class="submission-main">
        <div class="submission-header">
          <div class="submission-date">${submission.date}</div>
          <div class="submission-title">${submission.position}</div>
        </div>

        <div class="submission-company">${submission.company}</div>
        ${
          submission.companyPhone
            ? `<div class="submission-company">رقم الشركة: ${submission.companyPhone}</div>`
            : ""
        }

        ${
          submission.description
            ? `<div class="submission-description">${submission.description}</div>`
            : ""
        }

        <div class="submission-footer">
          <span class="badge ${
            submission.status === "pending"
              ? "badge-pending"
              : submission.status === "accepted"
              ? "badge-accepted"
              : "badge-rejected"
          }">
            ${formatStatusArabic(submission.status)}
          </span>

          ${
            submission.videoUrl
              ? `<a href="${submission.videoUrl}" target="_blank" class="submission-link">
                   رابط الإعلان / الفيديو
                 </a>`
              : ""
          }
        </div>
      </div>
    `;

    submissionsContainer.appendChild(card);
  });

  const checkboxes =
    submissionsContainer.querySelectorAll(".submission-select-checkbox");
  checkboxes.forEach((cb) => {
    cb.addEventListener("change", () => {
      const id = cb.getAttribute("data-id");
      if (!id) return;
      if (cb.checked) {
        selectedIds.add(id);
      } else {
        selectedIds.delete(id);
      }
    });
  });
}

function renderAll() {
  renderStats();
  renderSubmissionsList();
}

// Actions

function handleAddSubmission(e) {
  e.preventDefault();
  if (!inputPosition || !inputCompany || !inputDate) return;

  const position = inputPosition.value.trim();
  const company = inputCompany.value.trim();
  const date = inputDate.value;
  const description = textareaDescription ? textareaDescription.value.trim() : "";
  const companyPhone = inputCompanyPhone ? inputCompanyPhone.value.trim() : "";
  const videoUrl = inputVideoUrl ? inputVideoUrl.value.trim() : "";

  if (!position || !company) {
    showToast("الرجاء إدخال المنصب واسم الشركة على الأقل", "error");
    return;
  }

  const newSub = {
    id: Date.now().toString(),
    position,
    company,
    description,
    companyPhone: companyPhone || undefined,
    date: date || new Date().toISOString().split("T")[0],
    status: "pending",
    videoUrl: videoUrl || undefined
  };

  submissions.push(newSub);
  showToast("✅ تم إضافة التقديم بنجاح", "success");

  inputPosition.value = "";
  inputCompany.value = "";
  if (inputDate) inputDate.value = "";
  if (textareaDescription) textareaDescription.value = "";
  if (inputCompanyPhone) inputCompanyPhone.value = "";
  if (inputVideoUrl) inputVideoUrl.value = "";

  renderAll();
}

function handleApplyBulkStatus(e) {
  e.preventDefault();

  if (!newStatusForBulk) {
    showToast("الرجاء اختيار حالة جديدة للتقديمات المحددة", "error");
    return;
  }
  if (selectedIds.size === 0) {
    showToast("الرجاء اختيار تقديم واحد على الأقل", "error");
    return;
  }

  let changedCount = 0;
  submissions = submissions.map((s) => {
    if (selectedIds.has(s.id)) {
      changedCount += 1;
      return { ...s, status: newStatusForBulk };
    }
    return s;
  });

  const statusText =
    newStatusForBulk === "accepted"
      ? "مقبول"
      : newStatusForBulk === "rejected"
      ? "مرفوض"
      : "قيد المراجعة";

  showToast(`✅ تم تحديث ${changedCount} تقديمات إلى الحالة: ${statusText}`, "success");

  selectedIds = new Set();
  if (selectBulkStatus) selectBulkStatus.value = "";
  newStatusForBulk = "";

  renderAll();
}

// Filters

function setActiveFilter(filter) {
  currentFilter = filter;

  const allTabs = [tabAll, tabPending, tabAccepted, tabRejected];
  allTabs.forEach((tab) => {
    if (!tab) return;
    tab.classList.remove("active-tab");
  });

  let activeTab = null;
  if (filter === "all") activeTab = tabAll;
  else if (filter === "pending") activeTab = tabPending;
  else if (filter === "accepted") activeTab = tabAccepted;
  else if (filter === "rejected") activeTab = tabRejected;

  if (activeTab) activeTab.classList.add("active-tab");

  renderSubmissionsList();
}

// Init

function initSubmissionsPage(initialSubmissions) {
  if (!Array.isArray(initialSubmissions)) {
    initialSubmissions = [];
  }
  submissions = initialSubmissions;

  submissionsContainer = document.getElementById("submissions-list");
  statsPendingEl = document.getElementById("stats-pending");
  statsAcceptedEl = document.getElementById("stats-accepted");
  statsRejectedEl = document.getElementById("stats-rejected");
  statsTotalEl = document.getElementById("stats-total");

  formAdd = document.getElementById("submission-form");
  inputPosition = document.getElementById("position");
  inputCompany = document.getElementById("company");
  inputDate = document.getElementById("date");
  inputCompanyPhone = document.getElementById("companyPhone");
  textareaDescription = document.getElementById("description");
  inputVideoUrl = document.getElementById("videoUrl");

  selectBulkStatus = document.getElementById("bulk-status");
  btnApplyBulk = document.getElementById("bulk-apply");

  tabAll = document.getElementById("tab-all");
  tabPending = document.getElementById("tab-pending");
  tabAccepted = document.getElementById("tab-accepted");
  tabRejected = document.getElementById("tab-rejected");

  if (formAdd) {
    formAdd.addEventListener("submit", handleAddSubmission);
  }

  if (selectBulkStatus) {
    selectBulkStatus.addEventListener("change", () => {
      const value = selectBulkStatus.value;
      if (["pending", "accepted", "rejected"].includes(value)) {
        newStatusForBulk = value;
      } else {
        newStatusForBulk = "";
      }
    });
  }

  if (btnApplyBulk) {
    btnApplyBulk.addEventListener("click", handleApplyBulkStatus);
  }

  if (tabAll) tabAll.addEventListener("click", () => setActiveFilter("all"));
  if (tabPending) tabPending.addEventListener("click", () => setActiveFilter("pending"));
  if (tabAccepted) tabAccepted.addEventListener("click", () => setActiveFilter("accepted"));
  if (tabRejected) tabRejected.addEventListener("click", () => setActiveFilter("rejected"));

  renderAll();
}

// تشغيل تلقائي بعد تحميل الصفحة
document.addEventListener("DOMContentLoaded", function () {
  // ممكن تحطين بيانات مبدئية هنا لو تبين تجارب
  initSubmissionsPage([]);
});
