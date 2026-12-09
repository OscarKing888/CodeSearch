import * as vscode from 'vscode';
import { IndexManager } from '../index/IndexManager';
import { UnexpectedIndexFileError } from '../index/indexFileDeletion';
import { samePath } from '../index/sharedIndexStorage';
import { withIndexFileInfo } from '../index/indexDiskUsage';
import { openDirectoryInFileManager, openIndexSourceFolder } from './openIndexSourceFolder';
import { loadPeerRegistryIndexes, PeerIndexEntry } from '../index/indexDiscovery';
import {
  attachExternalIndex,
  attachIndex,
  browseAndAttachIndex,
  createStandaloneIndex,
  deleteIndex,
  detachIndex,
  findServiceById,
  formatCandidateSource,
  getIndexListPayload,
  IndexManagementWorkspaceContext,
  IndexOperationResult,
  refreshAllIndexes,
  refreshIndexById,
  renameIndex,
  saveWorkspaceIndexBinding,
  selectPrimaryIndex,
  setMappings,
  setExcludeRules,
  useSharedPrimaryIndex,
} from './IndexManagementService';

const PEER_INDEX_CACHE_TTL_MS = 3_000;

interface IndexManageBinding {
  generation: number;
  manager: IndexManager;
  workspaceContext: IndexManagementWorkspaceContext;
}

export class IndexManagePanel {
  private static instance: IndexManagePanel | undefined;
  private panel: vscode.WebviewPanel | undefined;
  private progressTimer: ReturnType<typeof setTimeout> | undefined;
  private stateTimer: ReturnType<typeof setTimeout> | undefined;
  private manager!: IndexManager;
  private workspaceContext!: IndexManagementWorkspaceContext;
  private bindingGeneration = 0;
  private listRequest = 0;
  private activeOperationGeneration: number | undefined;
  private externalIndexes: PeerIndexEntry[] = [];
  private externalIndexesLoadedAt = 0;
  private externalIndexesLoad: Promise<PeerIndexEntry[]> | undefined;
  private readonly onProgress = () => this.scheduleProgressRefresh();
  private readonly onIndexesChanged = () => this.scheduleRefresh();

  constructor(
    private readonly extensionUri: vscode.Uri,
    manager: IndexManager,
    workspaceContext: IndexManagementWorkspaceContext,
    private readonly context: vscode.ExtensionContext
  ) {
    this.rebind(manager, workspaceContext);
  }

  static register(
    context: vscode.ExtensionContext,
    manager: IndexManager,
    workspaceContext: IndexManagementWorkspaceContext
  ): IndexManagePanel {
    if (!IndexManagePanel.instance) {
      IndexManagePanel.instance = new IndexManagePanel(
        context.extensionUri,
        manager,
        workspaceContext,
        context
      );
      context.subscriptions.push({
        dispose: () => {
          IndexManagePanel.instance?.dispose();
          IndexManagePanel.instance = undefined;
        },
      });
    } else {
      IndexManagePanel.instance.rebind(manager, workspaceContext);
    }
    return IndexManagePanel.instance;
  }

  rebind(manager: IndexManager, workspaceContext: IndexManagementWorkspaceContext): void {
    this.bindingGeneration++;
    this.activeOperationGeneration = undefined;
    clearTimeout(this.progressTimer);
    clearTimeout(this.stateTimer);
    this.externalIndexes = [];
    this.externalIndexesLoadedAt = 0;
    this.externalIndexesLoad = undefined;
    if (this.manager) {
      this.manager.off('progress', this.onProgress);
      this.manager.off('indexesChanged', this.onIndexesChanged);
    }
    this.manager = manager;
    this.workspaceContext = workspaceContext;
    manager.on('progress', this.onProgress);
    manager.on('indexesChanged', this.onIndexesChanged);
    void this.sendIndexes(this.captureBinding());
  }

  static show(): void {
    IndexManagePanel.instance?.reveal();
  }

  reveal(): void {
    if (this.panel) {
      this.panel.reveal(vscode.ViewColumn.One);
      void this.sendIndexes(this.captureBinding());
      return;
    }

    this.panel = vscode.window.createWebviewPanel(
      'codeSearch.manageIndexes',
      'Manage Indexes',
      vscode.ViewColumn.One,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [this.extensionUri],
      }
    );

    this.panel.webview.html = this.getHtml(this.panel.webview);
    this.panel.onDidChangeViewState(({ webviewPanel }) => {
      if (webviewPanel.active) void this.sendIndexes(this.captureBinding());
    });
    this.panel.onDidDispose(() => {
      this.panel = undefined;
    });

    this.panel.webview.onDidReceiveMessage((msg) => {
      const binding = this.captureBinding();
      void this.handleMessage(msg, binding).catch((error) =>
        this.toast(
          binding,
          error instanceof Error ? error.message : String(error),
          true,
          typeof msg?.requestId === 'string' ? msg.requestId : undefined
        )
      );
    });
  }

  private scheduleRefresh(): void {
    if (!this.panel) {
      return;
    }
    clearTimeout(this.stateTimer);
    this.stateTimer = setTimeout(() => {
      void this.sendIndexes(this.captureBinding());
    }, 100);
  }

  private scheduleProgressRefresh(): void {
    if (!this.panel) {
      return;
    }
    clearTimeout(this.progressTimer);
    this.progressTimer = setTimeout(() => {
      void this.sendProgress(this.captureBinding());
    }, 250);
  }

  private captureBinding(): IndexManageBinding {
    return {
      generation: this.bindingGeneration,
      manager: this.manager,
      workspaceContext: this.workspaceContext,
    };
  }

  private isCurrentBinding(binding: IndexManageBinding): boolean {
    return (
      binding.generation === this.bindingGeneration &&
      binding.manager === this.manager &&
      binding.workspaceContext === this.workspaceContext
    );
  }

  /** True when the id is known only from a peer registry (not local). */
  private isExternalOnlyId(binding: IndexManageBinding, id: string): boolean {
    if (binding.manager.getRegistry().getById(id)) {
      return false;
    }
    return this.externalIndexes.some((entry) => entry.meta.id === id);
  }

  private async refreshExternalIndexes(binding: IndexManageBinding, reload = false): Promise<PeerIndexEntry[]> {
    const now = Date.now();
    if (
      !reload && this.externalIndexesLoad === undefined &&
      now - this.externalIndexesLoadedAt < PEER_INDEX_CACHE_TTL_MS
    ) {
      return this.externalIndexes;
    }
    if (reload || !this.externalIndexesLoad) {
      const registryPath = binding.manager.getRegistry().getPath();
      const load = loadPeerRegistryIndexes(registryPath)
        .then((entries) => {
          if (this.isCurrentBinding(binding) && this.externalIndexesLoad === load) {
            this.externalIndexes = entries;
            this.externalIndexesLoadedAt = Date.now();
          }
          return entries;
        })
        .catch(() => {
          // Peer discovery is best-effort; keep the last good cache.
          return this.externalIndexes;
        })
        .finally(() => {
          if (this.externalIndexesLoad === load) this.externalIndexesLoad = undefined;
        });
      this.externalIndexesLoad = load;
    }
    return this.externalIndexesLoad;
  }

  private async sendIndexes(binding: IndexManageBinding): Promise<void> {
    if (!this.panel || !this.isCurrentBinding(binding)) {
      return;
    }
    const request = ++this.listRequest;
    const [externalIndexes] = await Promise.all([
      this.refreshExternalIndexes(binding),
      // A peer can be replacing its registry. Keep the last readable local
      // snapshot for display; deletion always revalidates under the registry lease.
      binding.manager.getRegistry().refreshFromDisk().catch(() => undefined),
    ]);
    if (!this.panel || !this.isCurrentBinding(binding)) {
      return;
    }
    const payload = getIndexListPayload(
      binding.manager,
      binding.workspaceContext,
      externalIndexes
    );
    const indexes = await withIndexFileInfo(payload.indexes);
    if (!this.panel || !this.isCurrentBinding(binding) || request !== this.listRequest) {
      return;
    }
    await this.panel.webview.postMessage({
      type: 'indexes',
      translations: vscode.l10n.bundle,
      ...payload,
      indexes,
    });
  }

  private async sendProgress(binding: IndexManageBinding): Promise<void> {
    if (!this.panel || !this.isCurrentBinding(binding)) {
      return;
    }
    const payload = getIndexListPayload(
      binding.manager,
      binding.workspaceContext,
      this.externalIndexes
    );
    if (!this.panel || !this.isCurrentBinding(binding)) {
      return;
    }
    await this.panel.webview.postMessage({
      type: 'progress',
      indexes: payload.indexes.map((item) => ({
        id: item.id,
        status: item.status,
        statusMessage: item.statusMessage,
        partial: item.partial,
        readOnly: item.readOnly,
        writerLabel: item.writerLabel,
      })),
      primary: payload.workspace.primary,
    });
  }

  private async toast(
    binding: IndexManageBinding,
    message: string,
    isError = false,
    requestId?: string
  ): Promise<void> {
    if (!this.panel || !this.isCurrentBinding(binding)) {
      return;
    }
    await this.panel.webview.postMessage({ type: 'toast', message, isError, requestId });
  }

  private async afterMutation(
    binding: IndexManageBinding,
    error: string | null,
    successMsg?: string,
    removal?: { dbPath: string; deleted?: boolean },
    requestId?: string
  ): Promise<void> {
    if (!this.isCurrentBinding(binding)) {
      return;
    }
    try {
      await saveWorkspaceIndexBinding(binding.manager, this.context, undefined, {
        removedSecondaryDbPaths: !error && removal ? [removal.dbPath] : undefined,
        deletedPrimaryDbPath: !error && removal?.deleted ? removal.dbPath : undefined,
      });
    } catch (cause) {
      if (error || !removal?.deleted) throw cause;
      error = vscode.l10n.t('The index was deleted, but the workspace binding could not be saved. {0}',
        cause instanceof Error ? cause.message : String(cause));
    }
    if (error) {
      await this.toast(binding, error, true, requestId);
    } else if (successMsg) {
      await this.toast(binding, successMsg, false, requestId);
    }
    await this.sendIndexes(binding);
  }

  private async afterOperation(
    binding: IndexManageBinding,
    result: IndexOperationResult,
    fallbackSuccess?: string
  ): Promise<void> {
    if (!this.isCurrentBinding(binding) || result.status === 'cancelled') {
      return;
    }
    if (result.status === 'error') {
      await this.toast(binding, result.message, true);
      return;
    }
    if (result.source) {
      binding.workspaceContext.primarySource = result.source;
    }
    await saveWorkspaceIndexBinding(
      binding.manager,
      this.context,
      result.source ?? binding.workspaceContext.primarySource
    );
    if (!this.isCurrentBinding(binding)) {
      return;
    }
    await this.toast(binding, result.message ?? fallbackSuccess ?? '', false);
    await this.sendIndexes(binding);
  }

  private async confirmForceDelete(binding: IndexManageBinding, id: string, expectedPath: string): Promise<void> {
    const { manager } = binding;
    const local = manager.getIndexMeta(id);
    const knownPeer = this.externalIndexes.find(entry => samePath(entry.meta.dbPath, expectedPath));
    const meta = local ?? (knownPeer?.meta.id === id ? knownPeer.meta : undefined);
    const changed = vscode.l10n.t('This index has changed. Refresh the list and try again.');
    if (!meta || !samePath(meta.dbPath, expectedPath)) {
      await this.toast(binding, changed, true);
      await this.sendIndexes(binding);
      return;
    }
    const target = { id, dbPath: meta.dbPath };
    const primary = manager.getPrimary();
    if (primary && samePath(primary.getDbPath(), target.dbPath)) {
      await this.toast(binding, vscode.l10n.t('Choose a different Primary index before deleting this database.'), true);
      return;
    }
    const action = vscode.l10n.t('Force delete');
    const sources = new Set(knownPeer?.sources.map(formatCandidateSource));
    if (local) sources.add(vscode.env.appName);
    const sourceList = new Intl.ListFormat(vscode.env.language, { style: 'short' }).format(sources);
    const choice = await vscode.window.showWarningMessage(
      vscode.l10n.t('Force delete “{0}”?', meta.name),
      {
        modal: true,
        detail: vscode.l10n.t(
          'Database: {0}\nRegistered in: {1}\n\nThis closes matching Secondary indexes in this window and permanently deletes the database, its SQLite journals and matching entries in the known IDE catalogs. Your source files are kept.',
          target.dbPath, sourceList
        ),
      },
      action
    );
    if (choice !== action || !this.isCurrentBinding(binding)) return;

    const peers = await this.refreshExternalIndexes(binding, true);
    if (!this.isCurrentBinding(binding)) return;
    const peer = peers.find(entry => samePath(entry.meta.dbPath, target.dbPath));
    let error: string | null = null;
    try {
      const result = await manager.forceDeleteIndex(target, {
        source: local ? 'local' : 'peer',
        peerRegistryPaths: [...(knownPeer?.registryPaths ?? []), ...(peer?.registryPaths ?? [])],
      });
      switch (result.status) {
        case 'primary':
          error = vscode.l10n.t('Choose a different Primary index before deleting this database.');
          break;
        case 'changed':
          error = changed;
          break;
        case 'busy':
          error = result.owner
            ? vscode.l10n.t('{0} is using this index. Close it there and retry.', result.owner)
            : vscode.l10n.t('The index is locked. Close any IDE, CLI or MCP session using it and retry.');
          break;
      }
    } catch (cause) {
      error = cause instanceof UnexpectedIndexFileError
        ? vscode.l10n.t('“{0}” is not a regular file. Verify the index path and retry.', cause.file)
        : vscode.l10n.t('Could not finish deleting the index. Check file access and retry. {0}',
          cause instanceof Error ? cause.message : String(cause));
    }
    if (!this.isCurrentBinding(binding)) return;
    await this.refreshExternalIndexes(binding, true);
    await this.afterMutation(
      binding, error, vscode.l10n.t('Index files and references deleted.'),
      { dbPath: target.dbPath, deleted: true }
    );
  }

  private async handleMessage(
    msg: {
      type: string;
      id?: string;
      dbPath?: string;
      root?: string;
      name?: string;
      text?: string;
      dirsText?: string;
      filesText?: string;
      globsText?: string;
      requestId?: string;
    },
    binding: IndexManageBinding
  ): Promise<void> {
    const exclusive = msg.type !== 'ready' && msg.type !== 'refresh' && msg.type !== 'openSourceFolder';
    if (exclusive && this.activeOperationGeneration === binding.generation) {
      await this.toast(
        binding,
        vscode.l10n.t('Another index operation is still in progress'),
        true,
        msg.requestId
      );
      return;
    }
    if (exclusive) {
      this.activeOperationGeneration = binding.generation;
    }
    try {
      const { manager, workspaceContext } = binding;
      switch (msg.type) {
      case 'ready':
      case 'refresh':
        await this.sendIndexes(binding);
        break;
      case 'openSourceFolder': {
        const { id, dbPath, root } = msg;
        if (typeof id !== 'string' || typeof root !== 'string' || typeof dbPath !== 'string') break;
        const meta = manager.getIndexMeta(id) ?? this.externalIndexes.find((entry) => entry.meta.id === id)?.meta;
        if (!meta || !samePath(meta.dbPath, dbPath)) {
          await this.toast(binding, vscode.l10n.t('This index has changed. Refresh the list and try again.'), true);
          break;
        }
        if (vscode.env.remoteName && this.context.extension.extensionKind === vscode.ExtensionKind.Workspace) {
          await this.toast(binding, vscode.l10n.t('This source folder is on a remote host. A local file manager cannot open it.'), true);
          break;
        }
        const rootDirs = findServiceById(manager, id)?.getRootDirs() ?? meta.rootDirs;
        const opened = await openIndexSourceFolder(
          { rootDirs, directoryMappings: meta.directoryMappings }, root,
          async (directory) => this.isCurrentBinding(binding) && await openDirectoryInFileManager(directory)
        );
        if (!opened) {
          await this.toast(binding, vscode.l10n.t('Could not open source folder “{0}”. Check the folder and its directory mapping.', root), true);
        }
        break;
      }
      case 'rename':
        if (msg.id && msg.name !== undefined) {
          if (this.isExternalOnlyId(binding, msg.id)) {
            await this.afterMutation(
              binding,
              'Open this index in search before renaming it in this IDE',
              undefined,
              undefined,
              msg.requestId
            );
            break;
          }
          await this.afterMutation(
            binding,
            await renameIndex(manager, msg.id, msg.name),
            'Renamed',
            undefined,
            msg.requestId
          );
        }
        break;
      case 'setMappings':
        if (msg.id && msg.text !== undefined) {
          if (this.isExternalOnlyId(binding, msg.id)) {
            await this.afterMutation(
              binding,
              'Open this index in search before editing mappings in this IDE',
              undefined,
              undefined,
              msg.requestId
            );
            break;
          }
          await this.afterMutation(
            binding,
            await setMappings(manager, msg.id, msg.text),
            'Mappings saved',
            undefined,
            msg.requestId
          );
        }
        break;
      case 'setExcludeRules':
        if (msg.id && msg.dirsText !== undefined && msg.filesText !== undefined && msg.globsText !== undefined) {
          if (this.isExternalOnlyId(binding, msg.id)) {
            await this.afterMutation(
              binding,
              'Open this index in search before editing exclude rules in this IDE',
              undefined,
              undefined,
              msg.requestId
            );
            break;
          }
          await this.afterMutation(
            binding,
            await setExcludeRules(manager, msg.id, msg.dirsText, msg.filesText, msg.globsText),
            'Exclude rules saved',
            undefined,
            msg.requestId
          );
        }
        break;
      case 'attach':
        if (msg.id) {
          if (manager.getRegistry().getById(msg.id)) {
            await this.afterMutation(binding, await attachIndex(manager, msg.id), 'Index attached');
          } else {
            const peer = this.externalIndexes.find((entry) => entry.meta.id === msg.id);
            if (!peer) {
              await this.afterMutation(binding, 'Index not found');
            } else {
              await this.afterMutation(
                binding,
                await attachExternalIndex(manager, peer.meta),
                'Index attached'
              );
            }
          }
        }
        break;
      case 'detach':
        if (msg.id) {
          const dbPath =
            manager.getAttachedIndex(msg.id)?.service.getDbPath() ??
            manager.getRegistry().getById(msg.id)?.dbPath;
          await this.afterMutation(
            binding,
            await detachIndex(manager, msg.id),
            'Index detached',
            dbPath ? { dbPath } : undefined
          );
        }
        break;
      case 'forceDelete':
        if (typeof msg.id === 'string' && typeof msg.dbPath === 'string') {
          await this.confirmForceDelete(binding, msg.id, msg.dbPath);
        }
        break;
      case 'delete':
        if (msg.id) {
          if (this.isExternalOnlyId(binding, msg.id)) {
            await this.afterMutation(
              binding,
              vscode.l10n.t('Delete this index from the IDE that registered it, or open it here first.')
            );
            break;
          }
          const meta = manager.getRegistry().getById(msg.id);
          if (meta) {
            const dbPath = meta.dbPath;
            const action = vscode.l10n.t('Delete');
            const confirm = await vscode.window.showWarningMessage(
              vscode.l10n.t('Permanently delete index “{0}”?', meta.name),
              {
                modal: true,
                detail: vscode.l10n.t('Database: {0}\n\nThe database and its SQLite index data will be permanently deleted.', dbPath),
              },
              action
            );
            if (confirm === action && this.isCurrentBinding(binding)) {
              await this.afterMutation(
                binding,
                await deleteIndex(manager, msg.id, true, dbPath),
                vscode.l10n.t('Index data deleted'),
                { dbPath, deleted: true }
              );
            }
          }
        }
        break;
      case 'refreshIndex':
        if (msg.id) {
          await this.afterMutation(
            binding,
            await refreshIndexById(manager, msg.id),
            'Index refreshed'
          );
        }
        break;
      case 'refreshAll':
        await this.afterMutation(
          binding,
          await refreshAllIndexes(manager),
          'All indexes refreshed'
        );
        break;
      case 'useSharedPrimary':
        await this.afterOperation(
          binding,
          await useSharedPrimaryIndex(manager, workspaceContext)
        );
        break;
      case 'selectPrimary':
        await this.afterOperation(
          binding,
          await selectPrimaryIndex(manager, workspaceContext)
        );
        break;
      case 'createIndex': {
        await this.afterOperation(binding, await createStandaloneIndex(manager));
        break;
      }
      case 'browseAndAttach': {
        await this.afterOperation(
          binding,
          await browseAndAttachIndex(manager, workspaceContext)
        );
        break;
      }
      }
    } finally {
      if (exclusive && this.activeOperationGeneration === binding.generation) {
        this.activeOperationGeneration = undefined;
      }
    }
  }

  private getHtml(webview: vscode.Webview): string {
    const scriptUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.extensionUri, 'dist', 'webview', 'manage.js')
    );
    const nonce = getNonce();
    const csp = `default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}';`;

    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy" content="${csp}">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Manage Indexes</title>
  <style>
    * { box-sizing: border-box; }
    [hidden] { display: none !important; }
    html, body { min-height: 100%; }
    body {
      max-width: 1120px;
      margin: 0 auto;
      padding: 24px;
      font-family: var(--vscode-font-family);
      font-size: var(--vscode-font-size);
      color: var(--vscode-foreground);
      background: var(--vscode-editor-background);
    }
    button, input, textarea { font: inherit; }
    button:focus-visible, input:focus-visible, textarea:focus-visible, summary:focus-visible {
      outline: 1px solid var(--vscode-focusBorder);
      outline-offset: 2px;
    }
    code, pre, .path, .root-list { font-family: var(--vscode-editor-font-family); }
    .page-header { margin-bottom: 14px; }
    .page-header h1 { margin: 0 0 4px; font-size: 20px; font-weight: 600; }
    .page-header p, .section-description, .setting-help {
      margin: 0;
      color: var(--vscode-descriptionForeground);
      font-size: 12px;
      line-height: 1.5;
    }
    .toast {
      display: none;
      position: sticky;
      top: 8px;
      z-index: 20;
      margin-bottom: 12px;
      padding: 8px 11px;
      border-radius: 4px;
      font-size: 12px;
    }
    .toast.visible { display: block; }
    .toast.error {
      background: var(--vscode-inputValidation-errorBackground);
      border: 1px solid var(--vscode-inputValidation-errorBorder);
    }
    .toast.ok {
      background: var(--vscode-inputValidation-infoBackground);
      border: 1px solid var(--vscode-inputValidation-infoBorder);
    }
    .workspace-context {
      margin-bottom: 20px;
      padding: 10px 0 14px;
      border-bottom: 1px solid var(--vscode-panel-border);
    }
    .context-main, .section-header, .subsection-header, .item-header, .inspector-header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 12px;
    }
    .eyebrow, .meta-label {
      display: block;
      margin-bottom: 3px;
      color: var(--vscode-descriptionForeground);
      font-size: 10px;
      letter-spacing: .08em;
      text-transform: uppercase;
    }
    .context-title { font-weight: 600; line-height: 1.45; word-break: break-word; }
    .context-badges, .item-badges, .action-row, .section-actions, .ue-chips {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 6px;
    }
    .context-details { margin-top: 8px; color: var(--vscode-descriptionForeground); font-size: 11px; }
    .context-details summary { width: fit-content; cursor: pointer; }
    .context-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
      gap: 10px 18px;
      margin-top: 10px;
    }
    .path { display: block; word-break: break-all; }
    .context-note {
      margin-top: 9px;
      padding: 7px 9px;
      border-left: 3px solid var(--vscode-focusBorder);
      background: var(--vscode-textBlockQuote-background);
      font-size: 12px;
      line-height: 1.45;
    }
    .context-note.warning { border-left-color: var(--vscode-editorWarning-foreground); }
    .index-layout { display: grid; gap: 22px; }
    .panel-section {
      border: 1px solid var(--vscode-panel-border);
      border-radius: 7px;
      background: var(--vscode-editorWidget-background);
    }
    .section-header { padding: 14px 16px; border-bottom: 1px solid var(--vscode-panel-border); }
    .section-header h2, .subsection-header h3, .inspector-header h2 {
      margin: 0 0 3px;
      font-weight: 600;
    }
    .section-header h2, .inspector-header h2 { font-size: 15px; }
    .subsection-header h3 { font-size: 12px; }
    .section-actions { justify-content: flex-end; }
    .btn {
      min-height: 28px;
      padding: 4px 11px;
      border: 0;
      border-radius: 4px;
      color: var(--vscode-button-secondaryForeground);
      background: var(--vscode-button-secondaryBackground);
      cursor: pointer;
      font-size: 12px;
      white-space: nowrap;
    }
    .btn:hover { background: var(--vscode-button-secondaryHoverBackground); }
    .btn-primary { color: var(--vscode-button-foreground); background: var(--vscode-button-background); }
    .btn-primary:hover { background: var(--vscode-button-hoverBackground); }
    .btn-danger { color: var(--vscode-errorForeground); }
    .btn-quiet { padding-inline: 8px; background: transparent; }
    .btn:disabled { opacity: .5; cursor: default; }
    .btn:disabled:hover { background: var(--vscode-button-secondaryBackground); }
    .primary-region { padding: 16px; }
    .primary-region-header { margin-bottom: 9px; }
    .primary-card {
      padding: 16px;
      border: 1px solid var(--vscode-focusBorder);
      border-left-width: 4px;
      border-radius: 6px;
      background: var(--vscode-editor-background);
    }
    .primary-card.selected { box-shadow: 0 0 0 1px var(--vscode-focusBorder); }
    .index-row {
      display: grid;
      grid-template-columns: minmax(0, 1fr) auto;
      gap: 12px;
      align-items: center;
      padding: 10px 12px;
      border-top: 1px solid var(--vscode-panel-border);
      background: var(--vscode-editor-background);
    }
    .index-row:first-child { border-top: 0; }
    .index-row.selected { box-shadow: inset 3px 0 var(--vscode-focusBorder); }
    .item-main { min-width: 0; }
    .item-header { justify-content: flex-start; align-items: center; gap: 8px; }
    .item-title { min-width: 0; font-size: 13px; font-weight: 600; word-break: break-word; }
    .item-subtitle {
      margin-top: 4px;
      color: var(--vscode-descriptionForeground);
      font-size: 11px;
      line-height: 1.4;
      word-break: break-all;
    }
    .item-meta {
      display: flex;
      flex-wrap: wrap;
      gap: 7px 14px;
      margin-top: 8px;
      color: var(--vscode-descriptionForeground);
      font-size: 11px;
    }
    .badge, .chip {
      display: inline-flex;
      align-items: center;
      min-height: 19px;
      padding: 1px 6px;
      border-radius: 10px;
      color: var(--vscode-badge-foreground);
      background: var(--vscode-badge-background);
      font-size: 10px;
      line-height: 1.35;
      white-space: nowrap;
    }
    .badge.primary { color: var(--vscode-button-foreground); background: var(--vscode-button-background); }
    .badge.secondary, .badge.shared { color: var(--vscode-foreground); background: var(--vscode-editor-inactiveSelectionBackground); }
    .badge.muted, .badge.external { opacity: .72; }
    .status-dot {
      display: inline-block;
      flex: 0 0 auto;
      width: 7px;
      height: 7px;
      margin-right: 5px;
      border-radius: 50%;
      background: var(--vscode-descriptionForeground);
    }
    .status-dot.upToDate, .status-dot.idle { background: var(--vscode-testing-iconPassed); }
    .status-dot.scanning, .status-dot.indexing { background: var(--vscode-editorWarning-foreground); }
    .status-dot.missing { background: var(--vscode-errorForeground); }
    .status-line { display: inline-flex; align-items: center; }
    .primary-card > .action-row {
      margin-top: 12px;
      padding-top: 10px;
      border-top: 1px solid var(--vscode-panel-border);
    }
    .rename-row { display: flex; flex: 1 1 100%; gap: 6px; align-items: center; min-width: 260px; }
    .rename-row input, .filter, textarea {
      color: var(--vscode-input-foreground);
      background: var(--vscode-input-background);
      border: 1px solid var(--vscode-input-border);
      border-radius: 3px;
    }
    .rename-row input, .filter { min-height: 28px; padding: 4px 8px; }
    .rename-row input { flex: 1; min-width: 120px; }
    .secondary-region { border-top: 1px solid var(--vscode-panel-border); }
    .subsection-header { align-items: center; padding: 11px 16px; background: var(--vscode-sideBar-background); }
    .subsection-copy { min-width: 0; }
    .subsection-copy p { margin: 0; color: var(--vscode-descriptionForeground); font-size: 11px; }
    .count {
      display: inline-block;
      min-width: 22px;
      margin-left: 5px;
      padding: 1px 6px;
      border-radius: 10px;
      text-align: center;
      color: var(--vscode-badge-foreground);
      background: var(--vscode-badge-background);
      font-size: 10px;
    }
    .inspector-panel { overflow: hidden; }
    .inspector-header { padding: 14px 16px; border-bottom: 1px solid var(--vscode-panel-border); }
    .inspector-title-path { color: var(--vscode-descriptionForeground); font-size: 11px; word-break: break-all; }
    .inspector-body { display: grid; gap: 14px; padding: 16px; }
    .settings-scope {
      min-width: 0;
      margin: 0;
      padding: 14px;
      border: 1px solid var(--vscode-panel-border);
      border-radius: 5px;
    }
    .settings-scope legend { padding: 0 7px; font-size: 13px; font-weight: 600; }
    .setting-block + .setting-block { margin-top: 15px; }
    .setting-title-row { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
    .setting-title { font-size: 12px; font-weight: 600; }
    .root-list, .readonly-rule {
      margin-top: 6px;
      padding: 8px 10px;
      border: 1px solid var(--vscode-input-border);
      border-radius: 3px;
      color: var(--vscode-input-foreground);
      background: var(--vscode-input-background);
      font-size: 11px;
      line-height: 1.5;
    }
    .root-list { max-height: 120px; overflow: auto; }
    .root-list > div + div { margin-top: 3px; }
    .source-roots { display: grid; gap: 4px; min-width: 0; }
    .source-root { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 8px; }
    .source-root .path { overflow-wrap: anywhere; }
    .open-source-root { font-family: var(--vscode-font-family); }
    .rules-grid, .additional-grid, .workspace-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 12px;
      margin-top: 10px;
    }
    .additional-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); }
    .readonly-rule { max-height: 132px; overflow: auto; white-space: pre-wrap; word-break: break-word; }
    .inherited-details { margin-top: 10px; }
    .inherited-details summary { cursor: pointer; color: var(--vscode-descriptionForeground); font-size: 11px; }
    .ue-chips { margin-top: 7px; }
    .chip.ue { color: var(--vscode-foreground); background: var(--vscode-editor-inactiveSelectionBackground); }
    .field-label { display: grid; gap: 5px; min-width: 0; color: var(--vscode-descriptionForeground); font-size: 11px; }
    textarea {
      width: 100%;
      min-height: 86px;
      padding: 7px 8px;
      resize: vertical;
      font-family: var(--vscode-editor-font-family);
      font-size: 11px;
      line-height: 1.45;
    }
    textarea[readonly] { opacity: .72; cursor: default; }
    .setting-footer { display: flex; justify-content: space-between; align-items: center; gap: 10px; margin-top: 10px; }
    .dirty-marker { visibility: hidden; color: var(--vscode-editorWarning-foreground); font-size: 11px; }
    .dirty-marker.visible { visibility: visible; }
    .access-panel { min-height: 100%; padding: 10px; border-radius: 4px; background: var(--vscode-editor-background); }
    .access-value { margin-top: 4px; font-weight: 600; }
    .access-panel .meta-label:not(:first-child) { margin-top: 14px; }
    .access-note { margin-top: 7px; color: var(--vscode-descriptionForeground); font-size: 11px; line-height: 1.45; }
    .available-panel .section-header { padding: 0 0 12px; border-bottom: 0; }
    .available-list {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(min(100%, 340px), 1fr));
      gap: 14px;
    }
    .available-card {
      min-width: 0;
      display: flex;
      flex-direction: column;
      gap: 10px;
      padding: 14px 16px;
      border: 1px solid var(--vscode-contrastBorder, var(--vscode-panel-border, var(--vscode-descriptionForeground)));
      border-radius: 6px;
      background: var(--vscode-editorWidget-background, var(--vscode-sideBar-background));
    }
    .available-card.selected { border-color: var(--vscode-focusBorder); }
    .available-card .item-title { margin: 0; }
    .available-card .item-meta { margin: 0; align-items: center; }
    .last-access strong { color: #77dfa7; font-variant-numeric: tabular-nums; }
    .vscode-light .last-access strong { color: #176c3c; }
    .vscode-high-contrast .last-access strong,
    .vscode-high-contrast-light .last-access strong { color: var(--vscode-foreground); }
    .available-card .path { font-size: 11px; }
    .available-card .action-row {
      margin-top: auto;
      padding-top: 10px;
      border-top: 1px solid var(--vscode-panel-border);
    }
    .available-card .rename-row { min-width: 0; flex-wrap: wrap; }
    .filter { width: min(280px, 42vw); }
    .empty {
      padding: 22px;
      color: var(--vscode-descriptionForeground);
      text-align: center;
      font-size: 12px;
    }
    .empty.compact { padding: 16px; }
    .sr-only {
      position: absolute;
      width: 1px;
      height: 1px;
      padding: 0;
      margin: -1px;
      overflow: hidden;
      clip: rect(0, 0, 0, 0);
      white-space: nowrap;
      border: 0;
    }
    @media (max-width: 800px) {
      body { padding: 16px; }
      .section-header, .context-main, .inspector-header { flex-direction: column; }
      .section-actions { justify-content: flex-start; }
      .index-row { grid-template-columns: 1fr; }
      .action-row { justify-content: flex-start; }
      .rules-grid, .additional-grid, .workspace-grid { grid-template-columns: 1fr; }
      .filter { width: 100%; }
    }
    @media (max-width: 520px) {
      body { padding: 12px; }
      .subsection-header { align-items: flex-start; flex-direction: column; }
      .rename-row { min-width: 0; width: 100%; flex-wrap: wrap; }
      .primary-region, .inspector-body { padding: 12px; }
    }
  </style>
</head>
<body>
  <header class="page-header">
    <h1>Workspace Indexes</h1>
    <p>Choose the Primary index for this workspace, then add Secondary indexes only when a search needs more sources.</p>
  </header>
  <div id="toast" class="toast" role="status" aria-live="polite"></div>
  <section id="workspaceSummary" class="workspace-context" aria-label="Current workspace"></section>
  <div class="index-layout" id="indexList">
    <section class="panel-section scope-panel" aria-labelledby="searchScopeHeading">
      <header class="section-header">
        <div>
          <h2 id="searchScopeHeading">Current search scope</h2>
          <p class="section-description">The Primary index is always searched. Secondary indexes extend the same query.</p>
        </div>
        <div class="section-actions">
          <button type="button" class="btn" id="btnRefreshAll">Refresh active</button>
        </div>
      </header>
      <div class="primary-region">
        <div class="subsection-header primary-region-header">
          <div class="subsection-copy">
            <h3>Primary index</h3>
            <p>The main index for this workspace.</p>
          </div>
          <div class="section-actions">
            <button type="button" class="btn btn-primary" id="btnUseShared">Use shared Primary</button>
            <button type="button" class="btn" id="btnChoosePrimary">Choose Primary...</button>
          </div>
        </div>
        <div id="primaryIndex"></div>
      </div>
      <section class="secondary-region" aria-labelledby="secondaryHeading">
        <header class="subsection-header">
          <div class="subsection-copy">
            <h3 id="secondaryHeading">Secondary indexes <span class="count" id="secondaryCount">0</span></h3>
            <p>Optional indexes included alongside the Primary.</p>
          </div>
          <div class="section-actions">
            <button type="button" class="btn btn-primary" id="btnAttach">Open Secondary...</button>
            <button type="button" class="btn" id="btnCreate">Create Secondary...</button>
          </div>
        </header>
        <div id="secondaryIndexes"></div>
      </section>
    </section>

    <section class="panel-section inspector-panel" id="indexInspector" aria-labelledby="inspectorHeading"></section>

    <section class="available-panel" aria-labelledby="availableHeading" lang="${vscode.env.language}">
      <header class="section-header">
        <div>
          <h2 id="availableHeading">${vscode.l10n.t('Available indexes')} <span class="count" id="availableCount">0</span></h2>
          <p class="section-description">${vscode.l10n.t('Known databases outside the current search scope.')}</p>
        </div>
        <label>
          <span class="sr-only">${vscode.l10n.t('Filter available indexes')}</span>
          <input type="text" class="filter" id="filterInput" placeholder="${vscode.l10n.t('Filter available indexes')}" />
        </label>
      </header>
      <div class="available-list" id="availableIndexes"></div>
    </section>
  </div>
  <script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
  }

  dispose(): void {
    this.bindingGeneration++;
    this.activeOperationGeneration = undefined;
    clearTimeout(this.progressTimer);
    clearTimeout(this.stateTimer);
    this.manager?.off('progress', this.onProgress);
    this.manager?.off('indexesChanged', this.onIndexesChanged);
    this.panel?.dispose();
    this.panel = undefined;
  }
}

function getNonce(): string {
  let text = '';
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  for (let i = 0; i < 32; i++) {
    text += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return text;
}
