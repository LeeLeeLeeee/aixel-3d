import { contextBridge, ipcRenderer } from 'electron'
import type { Run } from '../shared/studio'

const run: Run = cmd => ipcRenderer.invoke('studio', cmd)
contextBridge.exposeInMainWorld('studio', run)
