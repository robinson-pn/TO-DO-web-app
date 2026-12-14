// Keep task and preference data in separate browser storage entries.
const TASKS_STORAGE_KEY = "todo-app.tasks.v1";
const PREFERENCES_STORAGE_KEY = "todo-app.preferences.v1";

// Define the valid workflow states and their user-facing labels.
const STATUS_LABELS = {
  todo: "To do List",
  progress: "In Progress",
  done: "Done"
};

// Cache the main dashboard elements so event handlers can reuse them.
const dashboard = document.querySelector(".dashboard");
const board = document.querySelector(".kanban-board");
const searchInput = document.querySelector(".search-box input");
const toastRegion = document.querySelector(".toast-region");
const calendarGrid = document.querySelector(".dates-grid");
const monthLabel = document.querySelector(".month-label");
const tabs = document.querySelector(".tabs");
const projectList = document.querySelector(".project-list");

// Store the current task collection and interactive view state.
let tasks = loadTasks();
let preferences = loadPreferences();
let filters = { status: "all", progress: "all", due: "all" };
let sortMode = "none";
let activeView = "all";
let activeProject = "";
let selectedCalendarDate = "";
let calendarMonth = new Date(2025, 2, 1);
let openTaskMenu = null;
let dialogElement = null;
let toastTimer = null;

// Create an identifier that remains unique without requiring a library.
function createTaskId() {
  // Prefer the browser's cryptographically strong UUID generator.
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }

  // Use time plus random data as a fallback for older browsers.
  return `task-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

// Display a short status message and announce it to screen readers.
function showToast(message, isError = false) {
  // Stop the previous dismissal timer before showing another message.
  window.clearTimeout(toastTimer);

  // Create the notice with textContent so user data is never parsed as HTML.
  const toast = document.createElement("div");
  toast.className = isError ? "toast error" : "toast";
  toast.textContent = message;
  toastRegion.replaceChildren(toast);

  // Remove the notice after a short reading interval.
  toastTimer = window.setTimeout(() => {
    toast.remove();
  }, 3200);
}

// Convert a human-readable seed date into the date input's ISO format.
function toISODate(dateText) {
  // Parse the seed text as an English date and reject invalid values.
  const parsedDate = new Date(`${dateText} 00:00:00`);
  if (Number.isNaN(parsedDate.getTime())) {
    return "";
  }

  // Build a local-calendar date string without UTC timezone shifting.
  const year = parsedDate.getFullYear();
  const month = String(parsedDate.getMonth() + 1).padStart(2, "0");
  const day = String(parsedDate.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

// Read the initial task examples from the existing static dashboard cards.
function readSeedTasks() {
  // Read cards before the first render replaces the starter HTML.
  const seedCards = [...document.querySelectorAll(".kanban-column")];
  return seedCards.flatMap((column) => {
    // Infer the task status from the column that contains the card.
    const status = column.dataset.status;
    return [...column.querySelectorAll(".task-card")].map((card) => {
      // Pull the visible task fields from their existing elements.
      const title = card.querySelector(".card-heading h3")?.textContent.trim() || "Untitled task";
      const description = card.querySelector(".task-subtitle")?.textContent.trim() || "";
      const progressText = card.querySelector(".progress-label")?.textContent || "";
      const dateText = card.querySelector(".date-pill")?.textContent.trim() || "";
      const comments = Number(card.querySelector(".card-meta span:first-child")?.textContent.match(/\d+/)?.[0] || 0);
      const attachments = Number(card.querySelector(".card-meta span:last-child")?.textContent.match(/\d+/)?.[0] || 0);
      const progress = Number(progressText.match(/\d+/)?.[0] || 0);

      // Return the task record used by rendering, editing, and persistence.
      return {
        id: createTaskId(),
        title,
        description,
        status: STATUS_LABELS[status] ? status : "todo",
        progress: Math.max(0, Math.min(100, progress)),
        dueDate: toISODate(dateText),
        comments,
        attachments
      };
    });
  });
}

// Convert a value loaded from storage into a safe, normalized task record.
function normalizeStoredTask(value) {
  // Reject malformed records instead of rendering incomplete task cards.
  if (!value || typeof value !== "object" || typeof value.title !== "string" || !value.title.trim()) {
    return null;
  }

  // Validate status, percentage, and date fields before use.
  const status = STATUS_LABELS[value.status] ? value.status : "todo";
  const rawProgress = Number(value.progress);
  const dueDate = isValidISODate(value.dueDate) ? value.dueDate : "";

  // Return a normalized record with stable display-safe defaults.
  return {
    id: typeof value.id === "string" && value.id ? value.id : createTaskId(),
    title: value.title.trim(),
    description: typeof value.description === "string" ? value.description : "",
    status,
    progress: Number.isFinite(rawProgress) ? Math.max(0, Math.min(100, rawProgress)) : 0,
    dueDate,
    comments: Number.isInteger(value.comments) && value.comments >= 0 ? value.comments : 0,
    attachments: Number.isInteger(value.attachments) && value.attachments >= 0 ? value.attachments : 0
  };
}

// Check that a date string represents a real day in the Gregorian calendar.
function isValidISODate(value) {
  // Reject non-ISO strings before creating a Date instance.
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }

  // Compare parsed date components to catch impossible dates such as February 31.
  const [year, month, day] = value.split("-").map(Number);
  const parsedDate = new Date(year, month - 1, day);
  return parsedDate.getFullYear() === year
    && parsedDate.getMonth() === month - 1
    && parsedDate.getDate() === day;
}

// Load saved tasks, or initialize storage from the visible sample cards.
function loadTasks() {
  // Try reading the saved task collection from browser LocalStorage.
  try {
    const savedTasks = localStorage.getItem(TASKS_STORAGE_KEY);
    if (savedTasks === null) {
      const starterTasks = readSeedTasks();
      saveTasks(starterTasks);
      return starterTasks;
    }

    // Validate the storage shape and discard invalid individual records.
    const parsedTasks = JSON.parse(savedTasks);
    if (!Array.isArray(parsedTasks)) {
      throw new TypeError("Saved task data must be an array.");
    }
    const normalizedTasks = parsedTasks.map(normalizeStoredTask).filter(Boolean);

    // Notify the user if damaged entries had to be left out.
    if (normalizedTasks.length !== parsedTasks.length) {
      showToast("Some invalid saved tasks were skipped.", true);
      console.error("One or more saved task records were invalid and were skipped.");
    }
    return normalizedTasks;
  } catch (error) {
    // Report storage or parsing failures instead of hiding them.
    console.error("Unable to load saved tasks:", error);
    showToast("Saved tasks could not be loaded. Sample tasks are shown instead.", true);

    // Recover with the visible examples while keeping the failure explicit.
    const starterTasks = readSeedTasks();
    saveTasks(starterTasks);
    return starterTasks;
  }
}

// Save the current task collection and report storage failures clearly.
function saveTasks(tasksToSave = tasks) {
  // Serialize task records into the browser's local storage.
  try {
    localStorage.setItem(TASKS_STORAGE_KEY, JSON.stringify(tasksToSave));
    return true;
  } catch (error) {
    // Keep the app usable but make persistence failures visible.
    console.error("Unable to save tasks to LocalStorage:", error);
    showToast("Changes could not be saved in this browser.", true);
    return false;
  }
}

// Load persisted UI preferences and recover if the stored JSON is invalid.
function loadPreferences() {
  // Read saved preferences without preventing the board from loading.
  try {
    const savedPreferences = localStorage.getItem(PREFERENCES_STORAGE_KEY);
    if (!savedPreferences) {
      return {};
    }

    // Keep unexpected preference shapes from breaking strict-mode handlers.
    const parsedPreferences = JSON.parse(savedPreferences);
    if (!parsedPreferences || typeof parsedPreferences !== "object" || Array.isArray(parsedPreferences)) {
      throw new TypeError("Saved dashboard preferences must be an object.");
    }
    return parsedPreferences;
  } catch (error) {
    // Explain the damaged preference data and start with defaults.
    console.error("Unable to load dashboard preferences:", error);
    showToast("Dashboard preferences could not be loaded.", true);
    return {};
  }
}

// Persist view, theme, and sidebar preferences between page visits.
function savePreferences() {
  // Write only the display settings that are safe to restore.
  try {
    localStorage.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify(preferences));
  } catch (error) {
    // Show an error rather than implying the preference was saved.
    console.error("Unable to save dashboard preferences:", error);
    showToast("Dashboard preferences could not be saved.", true);
  }
}

// Format an ISO date for the compact task-card date pill.
function formatTaskDate(isoDate) {
  // Leave the date pill blank when the task has no due date.
  if (!isoDate) {
    return "No due date";
  }

  // Convert the date to a localized, readable day-month-year string.
  const [year, month, day] = isoDate.split("-").map(Number);
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric"
  }).format(new Date(year, month - 1, day));
}

// Build one task card using safe DOM text and the existing dashboard classes.
function createTaskCard(task) {
  // Create the card container and attach its state identifier.
  const card = document.createElement("article");
  card.className = "task-card";
  card.dataset.taskId = task.id;
  card.draggable = true;

  // Create the task title and its accessible action menu button.
  const heading = document.createElement("div");
  heading.className = "card-heading";
  const title = document.createElement("h3");
  title.textContent = task.title;
  const menuButton = document.createElement("button");
  menuButton.className = "more-button";
  menuButton.type = "button";
  menuButton.dataset.taskAction = "menu";
  menuButton.setAttribute("aria-label", `Actions for ${task.title}`);
  menuButton.innerHTML = '<i class="fa-solid fa-ellipsis" aria-hidden="true"></i>';
  heading.append(title, menuButton);

  // Create the task description and progress label.
  const description = document.createElement("p");
  description.className = "task-subtitle";
  description.textContent = task.description || "No description";
  const progressLabel = document.createElement("div");
  progressLabel.className = "progress-label";
  progressLabel.textContent = `Progress ${task.progress}%`;

  // Select the correct progress track color for the task's column.
  const progressTrack = document.createElement("div");
  progressTrack.className = "progress-track";
  if (task.status === "todo") {
    progressTrack.classList.add("todo-progress");
  } else if (task.status === "progress") {
    progressTrack.classList.add("progress-purple");
  } else {
    progressTrack.classList.add("progress-orange");
  }
  const progressFill = document.createElement("div");
  progressFill.className = "progress-fill";
  progressFill.style.width = `${task.progress}%`;
  progressTrack.append(progressFill);

  // Create the date pill and comment/attachment metadata.
  const footer = document.createElement("div");
  footer.className = "card-footer";
  const datePill = document.createElement("span");
  datePill.className = "date-pill";
  datePill.textContent = formatTaskDate(task.dueDate);
  const metadata = document.createElement("div");
  metadata.className = "card-meta";
  metadata.append(
    createMetadataItem("fa-regular fa-comment", task.comments, "comments"),
    createMetadataItem("fa-solid fa-paperclip", task.attachments, "attachments")
  );
  footer.append(datePill, metadata);

  // Assemble the finished card in its visual reading order.
  card.append(heading, description, progressLabel, progressTrack, footer);
  return card;
}

// Create a small icon-and-count element for task-card metadata.
function createMetadataItem(iconClass, count, label) {
  // Give the metadata a useful accessible name as well as a visual icon.
  const item = document.createElement("span");
  item.setAttribute("aria-label", `${count} ${label}`);
  const icon = document.createElement("i");
  icon.className = iconClass;
  icon.setAttribute("aria-hidden", "true");
  const value = document.createElement("span");
  value.textContent = String(count);
  item.append(icon, value);
  return item;
}

// Return the visible tasks after applying the current filters and sort.
function getVisibleTasks() {
  // Compare due dates against today's local calendar date.
  const today = new Date();
  const todayISO = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  const query = searchInput.value.trim().toLocaleLowerCase();

  // Filter on task content, project, date, progress, and workflow status.
  const visibleTasks = tasks.filter((task) => {
    const matchesSearch = !query
      || `${task.title} ${task.description}`.toLocaleLowerCase().includes(query);
    const matchesProject = !activeProject || task.title.toLocaleLowerCase() === activeProject.toLocaleLowerCase();
    const matchesStatus = filters.status === "all" || task.status === filters.status;
    const matchesProgress = filters.progress === "all"
      || (filters.progress === "complete" && task.progress === 100)
      || (filters.progress === "incomplete" && task.progress < 100);
    const matchesDue = filters.due === "all"
      || (filters.due === "overdue" && task.dueDate && task.dueDate < todayISO && task.status !== "done")
      || (filters.due === "today" && task.dueDate === todayISO)
      || (filters.due === "no-date" && !task.dueDate);
    const matchesCalendar = !selectedCalendarDate || task.dueDate === selectedCalendarDate;
    return matchesSearch && matchesProject && matchesStatus && matchesProgress && matchesDue && matchesCalendar;
  });

  // Apply the selected stable sort without mutating the stored task order.
  return visibleTasks.sort((first, second) => {
    if (sortMode === "title") {
      return first.title.localeCompare(second.title);
    }
    if (sortMode === "due-date") {
      return (first.dueDate || "9999-12-31").localeCompare(second.dueDate || "9999-12-31");
    }
    if (sortMode === "progress-asc") {
      return first.progress - second.progress;
    }
    if (sortMode === "progress-desc") {
      return second.progress - first.progress;
    }
    return 0;
  });
}

// Render visible tasks into their matching status columns.
function renderBoard() {
  // Group filtered tasks by status and replace the old rendered cards.
  const visibleTasks = getVisibleTasks();
  document.querySelectorAll(".kanban-column").forEach((column) => {
    const status = column.dataset.status;
    const taskList = column.querySelector(".task-list");
    const columnTasks = visibleTasks.filter((task) => task.status === status);
    const cards = columnTasks.map(createTaskCard);
    taskList.replaceChildren(...cards);

    // Explain why a column has no visible cards.
    if (cards.length === 0) {
      const emptyMessage = document.createElement("p");
      emptyMessage.className = "empty-column";
      emptyMessage.textContent = tasks.length ? "No matching tasks" : "No tasks yet";
      taskList.append(emptyMessage);
    }
  });

  // Refresh task totals whenever filtering or editing changes the board.
  renderOverview();
}

// Show live counts when the user selects the Overview tab.
function renderOverview() {
  // Remove the old summary before creating updated totals.
  document.querySelector(".overview-summary")?.remove();
  if (activeView !== "overview") {
    return;
  }

  // Count tasks by workflow state and calculate overall completion.
  const counts = {
    todo: tasks.filter((task) => task.status === "todo").length,
    progress: tasks.filter((task) => task.status === "progress").length,
    done: tasks.filter((task) => task.status === "done").length
  };
  const summary = document.createElement("section");
  summary.className = "overview-summary";
  summary.setAttribute("aria-label", "Task overview");
  Object.entries(counts).forEach(([status, count]) => {
    const stat = document.createElement("div");
    stat.className = "overview-stat";
    const value = document.createElement("strong");
    value.textContent = String(count);
    const label = document.createElement("span");
    label.textContent = STATUS_LABELS[status];
    stat.append(value, label);
    summary.append(stat);
  });

  // Place the summary directly above the board columns.
  board.before(summary);
}

// Save and redraw the board after a task data change.
function commitTaskChanges(message) {
  // Persist the updated task list before notifying the user.
  if (saveTasks()) {
    showToast(message);
  }
  renderBoard();
  renderCalendar();
}

// Build the task editor dialog once so future edits can reuse it.
function createTaskDialog() {
  // Create an accessible native dialog and its task form.
  const dialog = document.createElement("dialog");
  dialog.className = "task-dialog";
  dialog.setAttribute("aria-labelledby", "task-dialog-title");
  dialog.innerHTML = `
    <div class="dialog-header">
      <h2 class="dialog-title" id="task-dialog-title">New task</h2>
      <button class="dialog-close" type="button" aria-label="Close dialog">&times;</button>
    </div>
    <form>
      <label>Task title
        <input name="title" type="text" maxlength="80" required autocomplete="off">
      </label>
      <label>Description
        <textarea name="description" maxlength="240" rows="3"></textarea>
      </label>
      <label>Status
        <select name="status">
          <option value="todo">To do List</option>
          <option value="progress">In Progress</option>
          <option value="done">Done</option>
        </select>
      </label>
      <label>Progress: <output name="progress-output">0%</output>
        <input name="progress" type="range" min="0" max="100" step="5" value="0">
      </label>
      <label>Due date
        <input name="dueDate" type="date">
      </label>
      <div class="dialog-actions">
        <button class="cancel-action" type="button">Cancel</button>
        <button class="primary-action" type="submit">Save task</button>
      </div>
    </form>`;
  document.body.append(dialog);
  return dialog;
}

// Open the task dialog for either a new task or an existing task.
function openTaskDialog(status = "todo", task = null) {
  // Reuse the dialog instance and populate its fields for this operation.
  dialogElement = dialogElement || createTaskDialog();
  const form = dialogElement.querySelector("form");
  const formFields = form.elements;
  dialogElement.querySelector(".dialog-title").textContent = task ? "Edit task" : "New task";
  dialogElement.querySelector(".primary-action").textContent = task ? "Save changes" : "Create task";
  formFields.title.value = task?.title || "";
  formFields.description.value = task?.description || "";
  formFields.status.value = task?.status || status;
  formFields.progress.value = String(task?.progress ?? 0);
  formFields.dueDate.value = task?.dueDate || "";
  formFields["progress-output"].value = `${formFields.progress.value}%`;
  dialogElement.dataset.editingId = task?.id || "";
  dialogElement.showModal();
  formFields.title.focus();
}

// Create a task menu with edit, status-move, and delete actions.
function openCardMenu(card, task) {
  // Close any previously opened card menu before displaying a new one.
  closeTaskMenu();
  const menu = document.createElement("div");
  menu.className = "task-menu";
  menu.setAttribute("role", "menu");
  menu.dataset.menuFor = task.id;

  // Add menu actions that delegate task changes to shared handlers.
  const actions = [
    ["edit", "Edit task"],
    ["move", "Move to another column"],
    ["delete", "Delete task"]
  ];
  actions.forEach(([action, label]) => {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.taskAction = action;
    button.setAttribute("role", "menuitem");
    button.textContent = label;
    menu.append(button);
  });
  card.append(menu);
  openTaskMenu = menu;
  menu.querySelector("button")?.focus();
}

// Close the currently open task menu, if one exists.
function closeTaskMenu() {
  // Remove the menu from the DOM and clear its reference.
  openTaskMenu?.remove();
  openTaskMenu = null;
}

// Create and display the filter controls popover.
function openFilterPopover(trigger) {
  // Remove other popovers so only one board control stays open.
  closePopovers();
  const popover = document.createElement("div");
  popover.className = "control-popover";
  popover.setAttribute("role", "dialog");
  popover.setAttribute("aria-label", "Filter tasks");
  popover.innerHTML = `
    <p class="popover-title">Filter tasks</p>
    <label>Status
      <select name="status">
        <option value="all">All statuses</option>
        <option value="todo">To do List</option>
        <option value="progress">In Progress</option>
        <option value="done">Done</option>
      </select>
    </label>
    <label>Progress
      <select name="progress">
        <option value="all">Any progress</option>
        <option value="incomplete">Under 100%</option>
        <option value="complete">100% complete</option>
      </select>
    </label>
    <label>Due date
      <select name="due">
        <option value="all">Any due date</option>
        <option value="today">Due today</option>
        <option value="overdue">Overdue and not done</option>
        <option value="no-date">No due date</option>
      </select>
    </label>
    <button class="clear-filters" type="button">Clear filters</button>`;
  trigger.setAttribute("aria-expanded", "true");
  trigger.parentElement.append(popover);
  popover.querySelector('[name="status"]').value = filters.status;
  popover.querySelector('[name="progress"]').value = filters.progress;
  popover.querySelector('[name="due"]').value = filters.due;
  popover.querySelector("select")?.focus();
}

// Create and display the task sorting options popover.
function openSortPopover(trigger) {
  // Remove other popovers before showing the sort controls.
  closePopovers();
  const popover = document.createElement("div");
  popover.className = "control-popover";
  popover.setAttribute("role", "dialog");
  popover.setAttribute("aria-label", "Sort tasks");
  popover.innerHTML = `
    <p class="popover-title">Sort tasks by</p>
    <label>Order
      <select name="sort">
        <option value="none">Default order</option>
        <option value="title">Title (A to Z)</option>
        <option value="due-date">Due date (soonest first)</option>
        <option value="progress-asc">Progress (low to high)</option>
        <option value="progress-desc">Progress (high to low)</option>
      </select>
    </label>`;
  trigger.setAttribute("aria-expanded", "true");
  trigger.parentElement.append(popover);
  popover.querySelector('[name="sort"]').value = sortMode;
  popover.querySelector("select")?.focus();
}

// Close filter and sort popovers and reset their expanded indicators.
function closePopovers() {
  // Remove open popovers from their action group.
  document.querySelectorAll(".control-popover").forEach((popover) => popover.remove());

  // Mark both board action controls as collapsed.
  document.querySelectorAll('[data-action="filters"], [data-action="sort"]').forEach((button) => {
    button.setAttribute("aria-expanded", "false");
  });
}

// Render an accurate month grid with task due-date indicators.
function renderCalendar() {
  // Update the visible month and rebuild its valid date buttons.
  monthLabel.textContent = new Intl.DateTimeFormat("en-US", {
    month: "short",
    year: "numeric"
  }).format(calendarMonth);
  const year = calendarMonth.getFullYear();
  const month = calendarMonth.getMonth();
  const firstWeekday = new Date(year, month, 1).getDay();
  const numberOfDays = new Date(year, month + 1, 0).getDate();
  const dateCells = [];

  // Add blank cells so the first date aligns with its weekday.
  for (let blank = 0; blank < firstWeekday; blank += 1) {
    const emptyCell = document.createElement("span");
    emptyCell.setAttribute("aria-hidden", "true");
    dateCells.push(emptyCell);
  }

  // Add one selectable date cell for every day in this month.
  for (let day = 1; day <= numberOfDays; day += 1) {
    const dateButton = document.createElement("button");
    dateButton.type = "button";
    dateButton.textContent = String(day);
    dateButton.dataset.calendarDay = String(day);
    const isoDate = `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    dateButton.dataset.date = isoDate;
    dateButton.setAttribute("aria-label", new Intl.DateTimeFormat("en-US", {
      month: "long",
      day: "numeric",
      year: "numeric"
    }).format(new Date(year, month, day)));
    if (isoDate === selectedCalendarDate) {
      dateButton.classList.add("selected");
      dateButton.setAttribute("aria-pressed", "true");
    } else {
      dateButton.setAttribute("aria-pressed", "false");
    }
    if (tasks.some((task) => task.dueDate === isoDate)) {
      dateButton.classList.add("has-tasks");
    }
    dateCells.push(dateButton);
  }

  // Replace the existing sample dates with the computed month.
  calendarGrid.replaceChildren(...dateCells);
}

// Load the external icon stylesheet after app setup so a CDN never blocks the UI.
function loadIconStylesheet() {
  // Create the icon library link dynamically after the dashboard is interactive.
  const iconStylesheet = document.createElement("link");
  iconStylesheet.rel = "stylesheet";
  iconStylesheet.href = "https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.7.2/css/all.min.css";
  iconStylesheet.addEventListener("error", () => {
    // Report unavailable icons without disabling any dashboard controls.
    console.error("The icon stylesheet could not be loaded from its CDN.");
    showToast("Icons could not load; dashboard controls are still available.", true);
  });
  document.head.append(iconStylesheet);
}

// Restore saved theme and sidebar preferences on page load.
function applyPreferences() {
  // Toggle theme and collapsed-sidebar classes from saved settings.
  document.body.classList.toggle("theme-dark", preferences.theme === "dark");
  dashboard.classList.toggle("sidebar-collapsed", preferences.sidebarCollapsed === true);
  board.classList.toggle("list-view", preferences.listView === true);
  document.querySelector('[data-action="toggle-list-view"]')?.setAttribute(
    "aria-pressed",
    String(preferences.listView === true)
  );
  document.querySelector('[data-action="toggle-sidebar"]')?.setAttribute(
    "aria-expanded",
    String(preferences.sidebarCollapsed !== true)
  );
}

// Update the selected tab and apply its view behavior.
function selectView(view) {
  // Store the view and update selected state on all tabs.
  activeView = view;
  tabs.querySelectorAll(".tab").forEach((tab) => {
    const selected = tab.dataset.view === view;
    tab.classList.toggle("active", selected);
    tab.setAttribute("aria-pressed", String(selected));
  });

  // Reset project selection when returning to the complete board.
  if (view === "all") {
    activeProject = "";
    filters = { status: "all", progress: "all", due: "all" };
    selectedCalendarDate = "";
    searchInput.value = "";
  }

  // Guide the user toward the project cards when opening Project view.
  if (view === "project" && !activeProject) {
    showToast("Choose a project from Today's Project to filter the board.");
    document.querySelector(".project-widget").scrollIntoView({ behavior: "smooth", block: "nearest" });
  }
  board.classList.toggle("list-view", view === "list" || preferences.listView === true);
  renderBoard();
  renderCalendar();
}

// Keep the tab highlight synchronized when the header list toggle is used.
function updateSelectedTab(view) {
  // Select the matching tab without changing active search or filters.
  activeView = view;
  tabs.querySelectorAll(".tab").forEach((tab) => {
    const selected = tab.dataset.view === view;
    tab.classList.toggle("active", selected);
    tab.setAttribute("aria-pressed", String(selected));
  });
  board.classList.toggle("list-view", view === "list" || preferences.listView === true);
  renderBoard();
}

// Filter the board to tasks with a title matching a project card.
function selectProject(projectName) {
  // Select the project and switch to the project-focused view.
  activeProject = projectName;
  selectView("project");
  showToast(`Showing tasks for ${projectName}.`);
}

// Save a task from the create or edit dialog after validating its fields.
function saveTaskFromDialog(event) {
  // Prevent a native page submission and read the submitted form fields.
  event.preventDefault();
  const form = event.currentTarget;
  const title = form.elements.title.value.trim();
  const description = form.elements.description.value.trim();
  const status = form.elements.status.value;
  const progress = Number(form.elements.progress.value);
  const dueDate = form.elements.dueDate.value;

  // Reject empty titles and malformed form values with actionable feedback.
  if (!title) {
    form.elements.title.setCustomValidity("Enter a task title.");
    form.elements.title.reportValidity();
    return;
  }
  form.elements.title.setCustomValidity("");
  if (!STATUS_LABELS[status] || !Number.isFinite(progress) || progress < 0 || progress > 100) {
    showToast("Check the task status and progress values.", true);
    return;
  }

  // Update an existing task or add a new task to the selected status.
  const editingId = dialogElement.dataset.editingId;
  const existingTask = tasks.find((task) => task.id === editingId);
  if (existingTask) {
    Object.assign(existingTask, { title, description, status, progress, dueDate });
  } else {
    tasks.push({
      id: createTaskId(),
      title,
      description,
      status,
      progress,
      dueDate,
      comments: 0,
      attachments: 0
    });
  }

  // Close the editor and commit the updated task state.
  dialogElement.close();
  dialogElement.dataset.editingId = "";
  commitTaskChanges(existingTask ? "Task updated." : "Task created.");
}

// Handle menu commands for an individual task card.
function handleTaskMenuAction(actionButton) {
  // Find the selected task from its card and stored identifier.
  const card = actionButton.closest(".task-card");
  const task = tasks.find((item) => item.id === card?.dataset.taskId);
  if (!task) {
    showToast("That task could not be found.", true);
    closeTaskMenu();
    return;
  }

  // Run the requested edit, move, or delete operation.
  if (actionButton.dataset.taskAction === "edit") {
    closeTaskMenu();
    openTaskDialog(task.status, task);
  } else if (actionButton.dataset.taskAction === "move") {
    closeTaskMenu();
    openTaskDialog(task.status, task);
    dialogElement.querySelector('[name="status"]').focus();
    showToast("Choose a new status in the task editor.");
  } else if (actionButton.dataset.taskAction === "delete") {
    closeTaskMenu();
    if (window.confirm(`Delete "${task.title}"? This cannot be undone.`)) {
      tasks = tasks.filter((item) => item.id !== task.id);
      commitTaskChanges("Task deleted.");
    }
  }
}

// Update the board when a dragged task is dropped on a status column.
function handleTaskDrop(event) {
  // Ignore drops that did not originate from one of this board's cards.
  event.preventDefault();
  const taskId = event.dataTransfer.getData("text/plain");
  const targetColumn = event.target.closest(".kanban-column");
  const task = tasks.find((item) => item.id === taskId);
  if (!task || !targetColumn) {
    return;
  }

  // Move the task only when its destination status is different.
  const nextStatus = targetColumn.dataset.status;
  if (STATUS_LABELS[nextStatus] && task.status !== nextStatus) {
    task.status = nextStatus;
    commitTaskChanges(`Moved to ${STATUS_LABELS[nextStatus]}.`);
  }
}

// Connect the dialog controls and validation behavior.
function attachDialogHandlers() {
  // Initialize the native task dialog and reference its form.
  dialogElement = createTaskDialog();
  const form = dialogElement.querySelector("form");

  // Wire form submission, close, cancel, and progress value updates.
  form.addEventListener("submit", saveTaskFromDialog);
  dialogElement.querySelector(".dialog-close").addEventListener("click", () => dialogElement.close());
  dialogElement.querySelector(".cancel-action").addEventListener("click", () => dialogElement.close());
  form.elements.title.addEventListener("input", () => form.elements.title.setCustomValidity(""));
  form.elements.progress.addEventListener("input", () => {
    form.elements["progress-output"].value = `${form.elements.progress.value}%`;
  });
  dialogElement.addEventListener("click", (event) => {
    if (event.target === dialogElement) {
      dialogElement.close();
    }
  });
}

// Handle all click-driven board, sidebar, calendar, and utility interactions.
function handleDocumentClick(event) {
  // Resolve the nearest interactive element for delegated event handling.
  const target = event.target instanceof Element ? event.target : null;
  if (!target) {
    return;
  }
  const actionButton = target.closest("[data-action]");
  const taskAction = target.closest("[data-task-action]");
  const tab = target.closest("[data-view]");
  const menuLink = target.closest(".menu-item");
  const addButton = target.closest(".add-button");
  const monthButton = target.closest("[data-month-step]");
  const calendarDate = target.closest("[data-date]");
  const projectCard = target.closest(".project-card");

  // Open the add-task dialog with the clicked column's starting status.
  if (addButton) {
    openTaskDialog(addButton.closest(".kanban-column")?.dataset.status || "todo");
    return;
  }

  // Show or run actions from a task's three-dot menu.
  if (taskAction) {
    if (taskAction.dataset.taskAction === "menu") {
      const card = taskAction.closest(".task-card");
      const task = tasks.find((item) => item.id === card?.dataset.taskId);
      if (card && task) {
        if (openTaskMenu?.dataset.menuFor === task.id) {
          closeTaskMenu();
        } else {
          openCardMenu(card, task);
        }
      }
    } else {
      handleTaskMenuAction(taskAction);
    }
    return;
  }

  // Apply the selected dashboard view.
  if (tab) {
    selectView(tab.dataset.view);
    return;
  }

  // Handle navigation links as local view actions with clear feedback.
  if (menuLink) {
    event.preventDefault();
    document.querySelectorAll(".menu-item").forEach((item) => item.classList.remove("active"));
    menuLink.classList.add("active");
    const label = menuLink.querySelector("span")?.textContent.trim() || "";
    if (label === "Theme") {
      preferences.theme = preferences.theme === "dark" ? "light" : "dark";
      applyPreferences();
      savePreferences();
      showToast(`Switched to ${preferences.theme} theme.`);
    } else if (label === "Calendar") {
      document.querySelector(".calendar-widget").scrollIntoView({ behavior: "smooth", block: "nearest" });
    } else if (label === "Productivity") {
      selectView("overview");
    } else if (label === "Reminders") {
      filters.status = "todo";
      activeProject = "";
      selectView("all");
      filters.status = "todo";
      renderBoard();
      showToast("Showing tasks that still need attention.");
    } else if (label === "Sync") {
      if (saveTasks()) {
        showToast("Tasks saved in this browser. Cloud sync is not connected.");
      }
    } else {
      showToast(`${label} settings are not connected in this local app.`);
    }
    return;
  }

  // Expand or collapse the navigation, or show open-task notifications.
  if (actionButton) {
    const action = actionButton.dataset.action;
    if (action === "toggle-sidebar") {
      preferences.sidebarCollapsed = !preferences.sidebarCollapsed;
      applyPreferences();
      savePreferences();
    } else if (action === "notifications") {
      const openCount = tasks.filter((task) => task.status !== "done").length;
      showToast(openCount ? `You have ${openCount} task${openCount === 1 ? "" : "s"} still in progress.` : "All tasks are complete.");
    } else if (action === "toggle-list-view") {
      preferences.listView = !preferences.listView;
      applyPreferences();
      savePreferences();
      updateSelectedTab(preferences.listView ? "list" : activeProject ? "project" : "all");
      showToast(preferences.listView ? "List layout enabled." : "Board layout enabled.");
    } else if (action === "filters") {
      if (actionButton.getAttribute("aria-expanded") === "true") {
        closePopovers();
      } else {
        openFilterPopover(actionButton);
      }
    } else if (action === "sort") {
      if (actionButton.getAttribute("aria-expanded") === "true") {
        closePopovers();
      } else {
        openSortPopover(actionButton);
      }
    }
    return;
  }

  // Move the calendar one month in the selected direction.
  if (monthButton) {
    calendarMonth.setMonth(calendarMonth.getMonth() + Number(monthButton.dataset.monthStep));
    renderCalendar();
    return;
  }

  // Toggle the board's due-date filter when a calendar date is selected.
  if (calendarDate) {
    selectedCalendarDate = selectedCalendarDate === calendarDate.dataset.date ? "" : calendarDate.dataset.date;
    renderBoard();
    renderCalendar();
    showToast(selectedCalendarDate ? `Showing tasks due ${formatTaskDate(selectedCalendarDate)}.` : "Calendar date filter cleared.");
    return;
  }

  // Filter the board by the selected Today's Project summary.
  if (projectCard) {
    selectProject(projectCard.querySelector("h3")?.textContent.trim() || "");
    return;
  }

  // Focus the search field when the user clicks its magnifying-glass icon.
  if (target.closest(".search-box i")) {
    searchInput.focus();
    return;
  }

  // Close menus when the user clicks outside their controls.
  if (!target.closest(".task-menu") && !target.closest(".control-popover")) {
    closeTaskMenu();
    closePopovers();
  }
}

// Handle live filter and sort updates from their popovers.
function handlePopoverChange(event) {
  // Read the control that changed and update only its matching state.
  const control = event.target;
  if (!(control instanceof HTMLSelectElement)) {
    return;
  }
  if (control.name === "status" || control.name === "progress" || control.name === "due") {
    filters[control.name] = control.value;
    renderBoard();
  } else if (control.name === "sort") {
    sortMode = control.value;
    renderBoard();
  }
}

// Clear all active filters and project/date selections at once.
function clearAllFilters() {
  // Reset search, filter fields, project selection, and calendar selection.
  filters = { status: "all", progress: "all", due: "all" };
  activeProject = "";
  selectedCalendarDate = "";
  searchInput.value = "";
  renderBoard();
  renderCalendar();
  closePopovers();
  showToast("Filters cleared.");
}

// Add keyboard behavior to project summary cards.
function handleProjectCardKeydown(event) {
  // Support Enter and Space for cards that act as local filters.
  if ((event.key === "Enter" || event.key === " ") && event.target instanceof Element) {
    const projectCard = event.target.closest(".project-card");
    if (projectCard) {
      event.preventDefault();
      selectProject(projectCard.querySelector("h3")?.textContent.trim() || "");
    }
  }
}

// Register drag-and-drop handlers for the board's task cards and columns.
function attachDragHandlers() {
  // Start a drag with the task identifier and a move-friendly effect.
  board.addEventListener("dragstart", (event) => {
    const card = event.target.closest(".task-card");
    if (!card || !event.dataTransfer) {
      return;
    }
    card.classList.add("dragging");
    event.dataTransfer.setData("text/plain", card.dataset.taskId);
    event.dataTransfer.effectAllowed = "move";
  });

  // Remove the dragging style after the card leaves the pointer.
  board.addEventListener("dragend", (event) => {
    event.target.closest(".task-card")?.classList.remove("dragging");
    document.querySelectorAll(".kanban-column.drag-over").forEach((column) => column.classList.remove("drag-over"));
  });

  // Highlight the current column while a card is dragged over it.
  board.addEventListener("dragover", (event) => {
    const column = event.target.closest(".kanban-column");
    if (column) {
      event.preventDefault();
      column.classList.add("drag-over");
    }
  });

  // Remove the highlight after the drag pointer leaves a column.
  board.addEventListener("dragleave", (event) => {
    const column = event.target.closest(".kanban-column");
    if (column && !column.contains(event.relatedTarget)) {
      column.classList.remove("drag-over");
    }
  });

  // Commit a status move when a task is dropped onto another column.
  board.addEventListener("drop", handleTaskDrop);
}

// Attach the application-wide search, click, calendar, and storage listeners.
function attachApplicationHandlers() {
  // Update visible cards as the user types and clear the query with Escape.
  searchInput.addEventListener("input", renderBoard);
  searchInput.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      searchInput.value = "";
      renderBoard();
    }
  });

  // Delegate controls that are recreated whenever the board renders.
  document.addEventListener("click", handleDocumentClick);
  document.addEventListener("change", handlePopoverChange);
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      closeTaskMenu();
      closePopovers();
    }
  });
  document.addEventListener("click", (event) => {
    if (event.target instanceof Element && event.target.closest(".clear-filters")) {
      clearAllFilters();
    }
  });

  // Add keyboard access to project summaries in the utility panel.
  projectList.querySelectorAll(".project-card").forEach((card) => {
    card.setAttribute("role", "button");
    card.setAttribute("tabindex", "0");
  });
  projectList.addEventListener("keydown", handleProjectCardKeydown);

  // Reload saved tasks if another open tab updates this same app.
  window.addEventListener("storage", (event) => {
    if (event.key === TASKS_STORAGE_KEY && event.newValue) {
      try {
        const updatedTasks = JSON.parse(event.newValue);
        if (!Array.isArray(updatedTasks)) {
          throw new TypeError("Updated task data must be an array.");
        }
        tasks = updatedTasks.map(normalizeStoredTask).filter(Boolean);
        renderBoard();
        renderCalendar();
        showToast("Tasks updated from another browser tab.");
      } catch (error) {
        console.error("Unable to apply task updates from another tab:", error);
        showToast("Updates from another tab could not be loaded.", true);
      }
    }
  });
}

// Restore app preferences, create handlers, and render the initial dashboard.
function initializeDashboard() {
  // Apply saved theme and layout preferences before drawing the board.
  applyPreferences();
  attachDialogHandlers();
  attachDragHandlers();
  attachApplicationHandlers();
  renderBoard();
  renderCalendar();
  loadIconStylesheet();
}

// Start the interactive dashboard after the HTML controls are available.
initializeDashboard();