/**
 * Shared UI copy across modules. Guardrail: src/tests/messages-tone.test.ts.
 */

export const app = {
  name: "Modulus",
  offline: "You are offline. Changes will not be saved.",
  online: "Back online.",
  nothingToSave: "Nothing to save here. Click in the form you are editing, then save.",
  notFoundTitle: "Page not found",
  notFoundBody: "The page you are looking for does not exist.",
  errorTitle: "Something went wrong",
  errorBody: "The page could not be loaded.",
  retry: "Try again",
  goHome: "Go to home",
  loading: "Loading",
  menu: "Menu",
  skipToContent: "Skip to content",
  themeLabel: "Theme",
  themeSystem: "System",
  themeLight: "Light",
  themeDark: "Dark",
  themeToggle: "Toggle theme",
  openInNewWindow: "Open in new window",
  laserPointer: "Laser pointer",
  laserPointerHint: "Laser pointer (Alt+L)",
  laserPointerOn: "Laser pointer on",
  laserPointerOff: "Laser pointer off",
  sidebarToggle: "Toggle sidebar",
  collapseSidebar: "Collapse sidebar",
  expandSidebar: "Expand sidebar",
  notifications: "Notifications",
  notificationsWithCount: (n: number) => `Notifications — ${n} pending`,
  noNotifications: "No notifications",
  alarmsDue: "Due now",
  enableDesktopAlerts: "Turn on desktop alerts",
  filterAndSearch: "Filter and search",
  account: "Account",
  untitled: "Untitled",
  moduleNotAvailable: "This module is not available yet.",
  goToProjects: "Go to projects",
  readOnly: "This form is read-only. You do not have permission to edit.",
} as const;

export const nav = {
  dashboard: "Dashboard",
  projects: "Projects",
  dailyActivities: "Daily activities",
  todoLists: "To-do lists",
  notes: "Notes",
  whiteboard: "Whiteboards",
  boards: "Kanban/Scrum Boards",
  reports: "Reports",
  settings: "Settings",
  breadcrumb: "Breadcrumb",
} as const;

export const home = {
  title: "Dashboard",
} as const;

/** A document's forms, as short words on its row; the long ones name them in full. */
export const downloads = {
  word: "Word",
  wordOf: (document: string) => `Word document of ${document}`,
  pdf: "PDF",
  pdfOf: (document: string) => `PDF of ${document}`,
  print: "Print",
  printOf: (document: string) => `Print view of ${document}`,
} as const;

export const downloadRefused = {
  title: "This file could not be downloaded",
  unavailable: "The record no longer exists, or you do not have access to it.",
  tooLarge: "There is too much to fit in one PDF. Export it as CSV instead.",
  tooMany: (seconds: number) =>
    `You have asked for several files in a short time. Try again in ${seconds} ${seconds === 1 ? "second" : "seconds"}.`,
} as const;

export const actions = {
  save: "Save",
  cancel: "Cancel",
  delete: "Delete",
  edit: "Edit",
  create: "Create",
  close: "Close",
  undo: "Undo",
  clearFilters: "Clear filters",
  selectAll: "Select all",
  clearSelection: "Clear selection",
  confirm: "Confirm",
  fullscreen: "Full screen",
  exitFullscreen: "Exit full screen",
} as const;

/** A record's actions on its own row: a short word to read, and the whole of it to hear. */
export const rowActions = {
  new: "New",
  rename: "Rename",
  renameHint: "Double-click or press F2 to rename",
  of: (action: string, what: string, name: string) => `${action} ${what} ${name}`,
  more: (name: string) => `More actions for ${name}`,
} as const;

export const errors = {
  VALIDATION: "Check the highlighted fields.",
  rejected: "This couldn't be saved. Check the values and try again.",
  UNAUTHENTICATED: "Your session has ended. Sign in again.",
  sessionEnded: "Your session has ended. Sign in again, then save. Your text is still here.",
  signInNewTab: "Sign in (opens a new tab)",
  signedInAgain: "You are signed in again. Save once more.",
  userSwitched: "A different user signed in. Copy your text, then reload this page.",
  FORBIDDEN: "You do not have permission to do this.",
  FORBIDDEN_ROW: "You do not have access to this record.",
  RATE_LIMITED: "Too many changes in one minute. Wait a moment and try again.",
  NOT_FOUND: "This record no longer exists.",
  CONFLICT: "Someone else changed this record. Reload to see the latest version.",
  DUPLICATE: "A record with this name already exists.",
  QUOTA_EXCEEDED: "This project has no room left for this file.",
  LIMIT_REACHED: "This is full. Make room and try again.",
  INTERNAL: "Something went wrong. Try again.",
  notReached: "The app could not be reached. Your text is still here. Try again soon.",
  // None of these says what became of the work: a request that timed out may still be
  // running, and one that lost its connection may already have been carried out.
  databaseUnavailable: "The database is not responding. Try again in a few minutes.",
  databaseTimeout: "The database took too long to answer. It may be busy right now.",
  // An application failure, the only kind the user has to report: the same
  // reference is on the server's log line for it.
  internalWithReference: (reference: string) =>
    `Something went wrong. Try again. Reference: ${reference}`,
  summaryTitle: "The form could not be saved",
  dateOrder: (later: string, earlier: string) =>
    `${later} can't be before ${String(earlier).toLowerCase()}.`,
} as const;

export const auth = {
  loginTitle: "Sign in",
  username: "Username",
  password: "Password",
  showPassword: "Show password",
  signIn: "Sign in",
  signingIn: "Signing in",
  connecting: "Connecting to your data",
  connectionFailed: "We could not connect to your data. Select Sign in to try again.",
  signOut: "Sign out",
  signedOut: "You are signed out.",
  // Generic on purpose: never reveals whether the username exists,
  // is locked or is inactive (STANDARDS ┬º4).
  loginFailed: "Sign in failed. Check your username and password and try again.",
  // Same for every username: it says the database is down, nothing about the account.
  databaseUnavailable:
    "Sign in is not possible: the database is not responding. Try again shortly.",
  loginErrorTitle: "You could not be signed in",
  sessionExpired: "Your session has expired. Sign in again.",
  changePasswordTitle: "Choose a new password",
  changePasswordIntro: "You need to change your password before you can continue.",
  changePasswordNeutral: "Enter your current password and a new one.",
  currentPassword: "Current password",
  newPassword: "New password",
  confirmPassword: "Repeat new password",
  changePassword: "Change password",
  changePasswordLinks: "Any calendar links you made stop working. Make new ones after.",
  changingPassword: "Changing password",
  currentPasswordWrong: "The current password is not right.",
  newPasswordSame: "Choose a new password that is different from your current one.",
  passwordContainsName: "Choose a password that does not include your name or username.",
} as const;

export const desktopBackup = {
  title: "Backup copies",
  copyStopped: "Backups are no longer copied to your backup folder.",
  folderRefused: "This folder cannot be used for backup copies.",
  useDriveLetter:
    "Give the network folder a drive letter in File Explorer, then choose that drive.",
  chooseOutside: "Choose a folder outside the Modulus data folder.",
  choose: "Choose folder…",
  later: "Later",
  folderNotOpened: "The backups folder could not be opened.",
  openYourself: "Open this folder in File Explorer instead.",
  notFound: "The folder was not found. Connect its drive, or choose another folder.",
  notCopying: "Backups are not being copied yet. Choose a backup copy folder in the tray menu.",
  restoreFromNetwork: "Copy the backup to this PC first, then restore it.",
  restoreMayAsk: "Windows may ask for an administrator to approve copying the backup.",
  restoreNeedsAdmin: "Restoring needs a Windows administrator to approve it. Nothing was changed.",
  restoreLinked: "The backup is reached through a link. Copy it to this PC, then restore it.",
  restoreFileChanged: "The backup file changed while it was being copied. Nothing was changed.",
  restoreFolderMissing:
    "The protected restore folder is not set up. Run the Modulus installer again.",
  restoreBusy: "A restore is already in progress.",
  restoreCopying: "Checking and copying the backup. This can take a few minutes.",
  restoreNotABackup: "Choose a .bak file on this PC. Nothing was changed.",
  restoreCopyFailed: "The backup could not be copied for restoring. Nothing was changed.",
  restoreSetupChanged: "A setup file of Modulus has changed. Reinstall Modulus, then restore.",
  attachmentsAllHere: "Every attachment has a file on this PC.",
  attachmentsMissing: (count: number) =>
    count === 1
      ? "1 attachment has no file on this PC."
      : `${count} attachments have no file on this PC.`,
  attachmentsUnchecked: "The attachment files could not be checked.",
  restoreUnfinished: "Modulus must close and check your data. Open it again.",
  unfinishedTitle: "Restore not finished",
  unfinished: "Modulus cannot open until the restore is finished.",
  unfinishedSteps: "Choose Try again. If that fails, choose Repair connection.",
  unfinishedSafetyCopy: "The newest safety copy of your data is saved here:",
  unfinishedSendLog: "If it still does not open, send this log file to support:",
  tryAgain: "Try again",
  quit: "Close",
  openFolder: "Open folder",
  close: "OK",
} as const;

export const desktopAdmin = {
  title: "Administrator sign-in",
  welcome: "Welcome. Save this administrator password now.",
  replaced: "Nobody has signed in yet, so here is a new administrator password.",
  restored: "The restored data had no active administrator, so one was created.",
  recovered: "Here is the new administrator password.",
  credentials: (username: string, password: string) =>
    `Username:  ${username}\nPassword:  ${password}`,
  copied: "Copied. Paste it somewhere safe before you continue.",
  onlyThisOne: "Only this password works. Earlier ones have stopped working.",
  chooseOwn: "You choose your own password when you sign in.",
  copyPassword: "Copy password",
  next: "Continue",
  savedQuestion: "Have you saved the password?",
  savedDetail: "Modulus does not keep a copy. You need it to sign in.",
  showAgain: "Show it again",
  saved: "Yes, I have saved it",
  lost: "Lost the administrator password?",
  recoverQuestion: "Make a new administrator password?",
  recoverApproval: "Windows will ask an administrator of this PC to approve it.",
  recoverEffect: "The account “admin” is signed out everywhere. Its calendar links stop working.",
  recoverKept: "Your data is kept.",
  recoverOthers: "For any other account, ask a Modulus administrator.",
  recoverContinue: "Continue",
  cancel: "Cancel",
  declined: "The password was not changed.",
  declinedDetail: "An administrator of this PC has to approve it. Ask whoever manages this PC.",
  recoverFailed: "A new password could not be made.",
} as const;

export const desktopDatabase = {
  title: "Connection to your data",
  repair: "Repair connection",
  later: "Later",
  repairNeeded: "Modulus needs to repair its connection to your data.",
  permission: "Windows may ask for administrator approval. Your saved work will be kept.",
  failed: "The connection could not be restored.",
  support: "Try signing in again. If this continues, copy the support details and contact support.",
  copyDetails: "Copy support details",
  close: "Close",
  accessNeeded: "This Windows user is not yet allowed to open Modulus data on this PC.",
  accessPermission:
    "Windows will ask an administrator to approve it once. Your saved work will be kept.",
  accessApprove: "Approve this user",
  accessApproving: "Approving this Windows user…",
  accessSignOut: "Sign out of Windows and back in, then open Modulus again.",
  secureNeeded: "Modulus can now keep its database passwords private from other Windows users.",
  secureDetail:
    "One administrator approval, then Modulus restarts. Not an administrator? Click Later.",
  secureNow: "Protect now",
  securing: "Protecting the database passwords…",
  backupPermissionNeeded: "Modulus cannot check that your backups can be restored.",
  backupPermissionDetail:
    "One administrator approval puts this right. Choose Later and Modulus works without it.",
  backupPermissionFix: "Fix now",
  backupPermissionFixing: "Fixing the backup check…",
  restored: "Your data is available again",
  continue: "You can continue working or sign in again.",
} as const;

export const pageHistory = {
  undo: "Undo",
  redo: "Redo",
  undoWhat: (what: string) => `Undo: ${what}`,
  redoWhat: (what: string) => `Redo: ${what}`,
  nothingToUndo: "Nothing to undo",
  nothingToRedo: "Nothing to redo",
  shortcutUndo: "Ctrl+Z",
  shortcutRedo: "Ctrl+Y",
  undone: (what: string) => `Undone: ${what}`,
  redone: (what: string) => `Redone: ${what}`,
  stale: "That record changed, was deleted or is read-only now, so its steps were cleared.",
  failed: "Couldn't reach the server. Try again.",
  newRow: "new row",
  changesTo: (what: string) => `changes to ${what}`,
} as const;

export const feedback = {
  saved: "Saved",
  created: "Created",
  deleted: "Deleted",
  resultsAnnouncement: (count: number, total: number) =>
    count === total ? `${total} results` : `${count} of ${total} results`,
  savingState: "Saving",
  notSaved: "Not saved. Your text is kept here.",
  retry: "Try again",
  unsavedChangesTitle: "Discard changes?",
  unsavedChangesBody: "Your unsaved changes will be lost.",
  discard: "Discard",
  keepEditing: "Keep editing",
  copyMyText: "Copy my text",
  textCopied: "Text copied",
  textNotCopied: "The text could not be copied.",
} as const;

export const list = {
  search: "Search",
  sort: "Sort",
  /** The order control of a column header: what a click will ask for. */
  sortBy: (column: string) => `Sort by ${column}`,
  sortedAscending: (column: string) => `Sorted by ${column}, A to Z. Reverse the order`,
  sortedDescending: (column: string) => `Sorted by ${column}, Z to A. Reverse the order`,
  sortAnnouncement: (column: string, dir: "asc" | "desc") =>
    `Sorted by ${column}, ${dir === "asc" ? "A to Z" : "Z to A"}`,
  scrollTable: "Scroll the table sideways",
  filter: "Filter",
  viewToggle: "View",
  viewGrid: "Grid",
  viewList: "List",
  /** The ⋮ at the end of a list's bar. */
  more: "More",
  page: (page: number, pages: number) => `Page ${page} of ${pages}`,
  previousPage: "Previous page",
  nextPage: "Next page",
  selectedCount: (n: number) => (n === 1 ? "1 selected" : `${n} selected`),
  selectRow: (label: string) => `Select ${label}`,
  emptyTitle: "Nothing here yet",
  zeroResultsTitle: "No results",
  zeroResultsBody: "No records match your search or filters.",
  errorTitle: "The list could not be loaded",
  print: "Print",
} as const;

export const datasheet = {
  actions: "Actions",
  open: (row: string) => `Open ${row}`,
  cellLabel: (column: string, row: string) => `${column}, ${row}`,
  showAll: (column: string, row: string) => `Show all of ${column}, ${row}`,
  newEntry: "New entry",
  newEntryField: (column: string) => `New entry: ${column}`,
  addEntry: "Add entry",
  clearEntry: "Clear entry",
  notAdded: "Not added yet",
  noValue: "None",
  saved: (column: string) => `${column} saved`,
  notSaved: (column: string) => `${column} couldn't be saved. Check the value and try again.`,
  added: "Entry added",
  tableLayout: "Table layout",
  arrangeHint: "The top of the list is the leftmost column. You can also drag a column header.",
  moveColumnUp: (column: string) => `Move ${column} up`,
  moveColumnDown: (column: string) => `Move ${column} down`,
  rowHeight: (px: number) => `Row height: ${px} px`,
  resetLayout: "Reset order and sizes",
  columnsArranged: "Columns rearranged",
  layoutNotSaved: "This table layout could not be saved, so it will not outlast the page.",
  layoutSaved: "Table layout saved",
  resizeColumn: (column: string) => `Resize ${column}`,
  resizeRows: "Resize rows",
  editCell: (column: string) => `Edit ${column}`,
  largerEditor: "Larger editor",
} as const;

/** The Project column and filter of the cross-project lists (daily activities, to-dos). */
export const projectPicker = {
  header: "Project name",
  filter: "Project",
  all: "All projects",
  none: "No project",
  placeholder: "[No project]",
} as const;

export const lookupLists = {
  edit: (column: string) => `Edit dropdown list: ${column}`,
  editInline: "Edit list…",
  color: (label: string) => `Colour for ${label}`,
  noColor: "No colour",
  colors: {
    red: "Red",
    orange: "Orange",
    yellow: "Yellow",
    green: "Green",
    blue: "Blue",
    purple: "Purple",
    gray: "Grey",
  },
  tintRows: "Colour whole rows by this value",
  tintRowsHint: "Rows take the colour of their value in this list.",
  option: (position: number) => `Option ${position}`,
  moveUp: (label: string) => `Move ${label} up`,
  moveDown: (label: string) => `Move ${label} down`,
  remove: (label: string) => `Remove ${label}`,
  locked: "Locked",
  newOption: "New option",
  newOptionPlaceholder: "[New option…]",
  empty: "This list has no options.",
  labelRequired: "Enter a name.",
  labelTooLong: (max: number) => `Use ${max} characters or fewer.`,
  labelDuplicate: "This name is already in the list.",
  saved: (column: string) => `${column} list saved`,
} as const;

export const confirmDelete = {
  title: (entity: string, name: string) => `Delete ${entity} ${name}?`,
  body: "It will be removed from all lists. Undo can't restore it, but an administrator can.",
  bulkTitle: (count: number, entity: string) => `Delete ${count} ${entity}?`,
} as const;

export const print = {
  orientation: "Page direction",
  orientations: {
    portrait: "Portrait",
    landscape: "Landscape",
  },
} as const;

export const customColumns = {
  projectRequired: "Choose a project for this column.",
  activityTitle: "Activity columns",
  todoTitle: "To-do columns",
  supplierTitle: "Supplier columns",
  keywordTitle: "Keyword columns",
  everywhere: {
    hint: "Rename this list's columns for yourself. A new name changes the heading, never the data.",
    title: "Use these names everywhere?",
    body: "In every project, new ones too, and on entries with no project. Only you will see it.",
    later: "You can still rename one project's columns later.",
    yes: "Use everywhere",
    no: "Only here",
    action: "Use these names everywhere",
    done: "These names are now used everywhere",
  },
  kinds: {
    date: "Date picker",
    text: "Text field",
    document: "Document link",
    action: "Action button",
    choice: "Choice list",
  },
  actions: {
    signoff: "Sign off",
    todo: "Create to-do",
  },
  badDate: "Enter a date as YYYY-MM-DD",
  badLink: "Enter a web address that starts with http:// or https://",
  badSignOff: "A sign-off is either given or not",
  badChoice: "Pick one of the column's choices",
  badKind: "This kind of column cannot be added here",
  badValue: "This value cannot go in this column",
  nameRequired: "Give the column a name",
  actionRequired: "Pick what the button does",
  tooLong: (max: number) => `Use at most ${max.toLocaleString("en")} characters`,
  addColumn: "+ Add column",
  addColumnTitle: "New column",
  dropNewColumn: "Do not add this column",
  columnName: "Column name",
  columnKind: "What it holds",
  buttonDoes: "What the button does",
  add: "Add column",
  columns: "Columns",
  columnsTitle: "Columns",
  columnsHint: "Save keeps the new names. Moving or deleting a column happens at once.",
  rename: "Rename",
  save: "Save",
  moveLeft: "Move left",
  moveRight: "Move right",
  deleteColumn: "Delete column",
  deleteColumnPrompt: (name: string) =>
    `Delete the column "${name}" and its values? An administrator can restore them.`,
  signOff: "Sign off",
  signedOff: (name: string, when: string) => `Signed off by ${name}, ${when}`,
  clearSignOff: (column: string) => `Clear the sign-off in ${column}`,
  makeTodo: "Create to-do",
  openTodo: "Open to-do",
  todoMade: "To-do created",
  addLink: (column: string) => `Add a link in ${column}`,
  editLink: (column: string) => `Change the link in ${column}`,
  noColumns: "No columns added yet.",
} as const;

export const editPresence = {
  label: "Who else has this open",
  editing: (name: string) => `${name} is editing`,
  viewing: (name: string) => `${name} is viewing`,
  someoneEditing: (names: string) => `${names} is editing this now. You are viewing it.`,
  editAnyway: "Edit anyway",
  and: (first: string, second: string) => `${first} and ${second}`,
} as const;

export const conflictRecovery = {
  title: "Someone else saved this first",
  body: "Your changes were not saved. Choose what to do with them.",
  status: "Someone else saved this first. Your changes are still here.",
  resolve: "Choose what to do",
  download: "Download unsaved copy",
  saveAsNew: "Save as new copy",
  discard: "Discard and reload",
  copyOf: (name: string) => `${name} (copy)`,
  savedAsNew: "Saved as a new copy",
  downloaded: "Your unsaved copy was downloaded",
  fileName: (name: string) => `${name} unsaved copy`,
  record: "record",
} as const;

export const clientAttachments = {
  loading: "Loading attachments…",
} as const;

export const commonMessages = {
  app,
  nav,
  home,
  downloads,
  downloadRefused,
  actions,
  rowActions,
  errors,
  auth,
  desktopBackup,
  desktopAdmin,
  desktopDatabase,
  pageHistory,
  feedback,
  list,
  datasheet,
  projectPicker,
  lookupLists,
  confirmDelete,
  print,
  customColumns,
  editPresence,
  conflictRecovery,
  clientAttachments,
} as const;
