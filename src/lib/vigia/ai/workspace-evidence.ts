const paths = {
  asistencia: "/localizacion", pizarra: "/dashboard", "pizarra-hot-dog": "/dashboard",
  chat: "/dashboard", precios: "/cambios-precio", promos: "/promos-tienda", checklist: "/checklist",
  inventario: "/inventory", semaforo: "/semaforo-agentes", "semaforo-negro": "/checklist",
  "hot-dog": "/food-service/plan_hot_dog.html", "food-service": "/food-service",
  quejas: "/quejas", comprobantes: "/comprobantes", planimetria: "/planimetria-tienda",
} as const;

export type WorkspaceCapture = {
  accountId: string;
  anchor: string;
  publishedAt: string;
  attachment?: string;
};

export type WorkspaceEvidence = {
  section: keyof typeof paths;
  title: string;
  path: typeof paths[keyof typeof paths];
  capture?: WorkspaceCapture;
};

export function workspaceEvidence(section: WorkspaceEvidence["section"], title: string, capture?: WorkspaceCapture): WorkspaceEvidence {
  return { section, title, path: paths[section], ...(capture && { capture }) };
}
