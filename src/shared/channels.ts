export const IPC = {
  // Storage & State
  STORAGE_INIT: 'storage:init',
  STORAGE_MIGRATE_V1: 'storage:migrate-v1',
  STORAGE_SAVE_SETTINGS: 'storage:save-settings',
  STORAGE_SAVE_FILTERS: 'storage:save-filters',
  STORAGE_SET_WORKSPACE: 'storage:set-workspace',
  STORAGE_GET_BINS: 'storage:get-bins',
  STORAGE_ADD_BIN: 'storage:add-bin',
  STORAGE_REMOVE_BIN: 'storage:remove-bin',
  STORAGE_REORDER_BINS: 'storage:reorder-bins',
  STORAGE_GET_LOGS: 'storage:get-logs',
  STORAGE_SAVE_LOGS: 'storage:save-logs',
  STORAGE_SAVE_LOG_IMAGE_BUFFER: 'storage:save-log-image-buffer',
  STORAGE_SAVE_LOG_IMAGE_CLIPBOARD: 'storage:save-log-image-clipboard',
  STORAGE_CLEAR_LOG: 'storage:clear-log',
  STORAGE_CLEAR_ALL_LOGS: 'storage:clear-all-logs',
  STORAGE_REMOVE_LOG_SLOT: 'storage:remove-log-slot',
  STORAGE_GET_HOTLINKS: 'storage:get-hotlinks',
  STORAGE_SAVE_HOTLINKS: 'storage:save-hotlinks',
  STORAGE_GET_NOTES: 'storage:get-notes',
  STORAGE_SAVE_NOTES: 'storage:save-notes',
  STORAGE_SAVE_PROJECT_ORDER: 'storage:save-project-order',
  STORAGE_SAVE_FOLDER_ORDER: 'storage:save-folder-order',
  STORAGE_SAVE_OPEN_FOLDERS: 'storage:save-open-folders',

  // Workspace & Filesystem
  WORKSPACE_SELECT_FOLDER: 'workspace:select-folder',
  WORKSPACE_SELECT_COOKIE_FILE: 'workspace:select-cookie-file',
  WORKSPACE_SELECT_LOCAL_FILE: 'workspace:select-local-file',
  WORKSPACE_LIST_PROJECTS: 'workspace:list-projects',
  WORKSPACE_CREATE_PROJECT: 'workspace:create-project',
  WORKSPACE_OPEN_PROJECT: 'workspace:open-project',
  WORKSPACE_CLOSE_PROJECT: 'workspace:close-project',
  WORKSPACE_LIST_SUBFOLDERS: 'workspace:list-subfolders',
  WORKSPACE_CREATE_SUBFOLDER: 'workspace:create-subfolder',
  WORKSPACE_DELETE_PATH: 'workspace:delete-path',
  WORKSPACE_OPEN_EXPLORER: 'workspace:open-explorer',
  WORKSPACE_REFRESH_BINS: 'workspace:refresh-bins',
  WORKSPACE_PATH_EXISTS: 'workspace:path-exists',

  // Downloader & Local Transfer
  DOWNLOAD_RUN: 'download:run',
  DOWNLOAD_CANCEL_ALL: 'download:cancel-all',

  // System
  SYSTEM_SET_ALWAYS_ON_TOP: 'system:set-always-on-top',
  SYSTEM_OPEN_EXTERNAL: 'system:open-external',
  SYSTEM_READ_CLIPBOARD_TEXT: 'system:read-clipboard-text',

  // Main -> Renderer Push Events
  EVENT_LOG: 'event:log',
  EVENT_PROGRESS: 'event:progress',
  EVENT_WORKSPACE_CHANGED: 'event:workspace-changed',
  EVENT_PROJECT_CHANGED: 'event:project-changed',
  EVENT_BINS_CHANGED: 'event:bins-changed',
} as const;
