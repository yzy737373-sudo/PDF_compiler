import * as pdfjsLib from "./vendor/pdf.min.mjs";

const { PDFDocument, StandardFonts, rgb, degrees } = globalThis.PDFLib;
const fontkit = globalThis.fontkit;

pdfjsLib.GlobalWorkerOptions.workerSrc =
  "./vendor/pdf.worker.min.mjs";

const canvas = document.getElementById("pdfCanvas");
const ctx = canvas.getContext("2d");
const layer = document.getElementById("annotationLayer");
const loading = document.getElementById("loading");
const fileTitle = document.getElementById("fileTitle");
const filePath = document.getElementById("filePath");
const statusText = document.getElementById("statusText");
const savePath = document.getElementById("savePath");
const openPdfFile = document.getElementById("openPdfFile");
const pageNumber = document.getElementById("pageNumber");
const pageCount = document.getElementById("pageCount");
const pageStrip = document.getElementById("pageStrip");
const zoomRange = document.getElementById("zoomRange");
const zoomValue = document.getElementById("zoomValue");
const textValue = document.getElementById("textValue");
const fontSize = document.getElementById("fontSize");
const colorValue = document.getElementById("colorValue");
const widthValue = document.getElementById("widthValue");
const heightValue = document.getElementById("heightValue");
const imageFile = document.getElementById("imageFile");
const insertFile = document.getElementById("insertFile");
const insertRange = document.getElementById("insertRange");
const insertPosition = document.getElementById("insertPosition");
const replaceFile = document.getElementById("replaceFile");
const replaceSourcePage = document.getElementById("replaceSourcePage");
const keepReplaceEdits = document.getElementById("keepReplaceEdits");

let pdfDocument;
let pdfBytes;
let sourceName = "edited.pdf";
let page = 1;
let pages = 0;
let zoom = 1;
let viewportScale = 1;
let currentTool = "select";
let selectedId = null;
let annotations = [];
let history = [];
let dragState = null;
let drawingState = null;
let cjkFontBytes = null;
let cjkFontAvailable = false;
let cjkFontUrl = "./vendor/NotoSansSC.otf";
let pendingImage = null;
let renderSerial = 0;

const MAX_HISTORY = 16;
const DEFAULTS = {
  text: { text: "输入文字", fontSize: 16, color: "#111827", width: 160, height: 34 },
  whiteout: { width: 180, height: 44 },
  highlight: { width: 180, height: 28 },
  rect: { width: 180, height: 64, color: "#d43145" },
  pen: { color: "#111827", lineWidth: 3 },
  image: { width: 180, height: 120 },
};

boot().catch((error) => {
  console.error(error);
  setStatus(`载入失败：${error.message || error}`);
});

async function boot() {
  const metadata = await loadMetadata();
  cjkFontAvailable = Boolean(metadata.font || cjkFontUrl);
  if (metadata.font) cjkFontUrl = "font";

  attachEvents();
  resetEmptyState(metadata.outputDir);
}

async function loadMetadata() {
  try {
    const response = await fetch("metadata", { cache: "no-store" });
    if (!response.ok) throw new Error(`metadata ${response.status}`);
    return await response.json();
  } catch {
    return { font: "", outputDir: "浏览器下载目录" };
  }
}

function attachEvents() {
  document.querySelectorAll("[data-tool]").forEach((button) => {
    button.addEventListener("click", () => setTool(button.dataset.tool));
  });

  bindClick("prevPage", () => goToPage(page - 1));
  bindClick("nextPage", () => goToPage(page + 1));
  bindClick("deleteBtn", deleteSelected);
  bindClick("undoBtn", undo);
  bindClick("downloadBtn", downloadEditedPdf);
  bindClick("saveBtn", saveEditedPdf);
  bindClick("saveAsBtn", saveAsEditedPdf);
  bindClick("deletePageBtn", deleteCurrentPage);
  bindClick("duplicatePageBtn", duplicateCurrentPage);
  bindClick("movePageUpBtn", () => moveCurrentPage(-1));
  bindClick("movePageDownBtn", () => moveCurrentPage(1));
  bindClick("rotateLeftBtn", () => rotateCurrentPage(-90));
  bindClick("rotateRightBtn", () => rotateCurrentPage(90));
  bindClick("insertBlankBeforeBtn", () => insertBlankPage("before"));
  bindClick("insertBlankAfterBtn", () => insertBlankPage("after"));
  bindClick("insertPdfBtn", insertPdfPages);
  bindClick("replacePageBtn", replaceCurrentPage);

  openPdfFile.addEventListener("change", openSelectedPdf);
  pageNumber.addEventListener("change", () => goToPage(Number(pageNumber.value)));
  zoomRange.addEventListener("input", () => {
    zoom = Number(zoomRange.value) / 100;
    zoomValue.textContent = `${zoomRange.value}%`;
    renderPage();
  });

  imageFile.addEventListener("change", prepareImageTool);
  replaceFile.addEventListener("change", inspectReplaceFile);
  insertFile.addEventListener("change", inspectInsertFile);

  layer.addEventListener("pointerdown", handleLayerPointerDown);
  window.addEventListener("pointermove", handlePointerMove);
  window.addEventListener("pointerup", handlePointerUp);

  textValue.addEventListener("input", updateSelectedFromPanel);
  fontSize.addEventListener("input", updateSelectedFromPanel);
  colorValue.addEventListener("input", updateSelectedFromPanel);
  widthValue.addEventListener("input", updateSelectedFromPanel);
  heightValue.addEventListener("input", updateSelectedFromPanel);
}

function bindClick(id, handler) {
  document.getElementById(id).addEventListener("click", handler);
}

function resetEmptyState(outputDir) {
  pdfDocument = null;
  pdfBytes = null;
  sourceName = "edited.pdf";
  page = 1;
  pages = 0;
  selectedId = null;
  annotations = [];
  history = [];
  fileTitle.textContent = "PDF 编辑器";
  filePath.textContent = "请选择本机 PDF 文件";
  savePath.textContent = outputDir ? `保存目录：${outputDir}` : "";
  pageNumber.value = 1;
  pageNumber.max = 1;
  pageCount.textContent = "/ -";
  pageStrip.innerHTML = "";
  layer.innerHTML = "";
  canvas.width = 1;
  canvas.height = 1;
  canvas.style.width = "0";
  canvas.style.height = "0";
  layer.style.width = "0";
  layer.style.height = "0";
  loading.textContent = "请选择 PDF 文件";
  loading.classList.remove("hidden");
  setStatus("点击顶部“打开 PDF”，选择本机 PDF 后即可编辑。");
}

async function openSelectedPdf() {
  const file = openPdfFile.files?.[0];
  if (!file) return;

  try {
    if (file.type && file.type !== "application/pdf" && !file.name.toLowerCase().endsWith(".pdf")) {
      throw new Error("请选择 PDF 文件");
    }

    setStatus("正在打开 PDF...");
    const bytes = await file.arrayBuffer();
    await PDFDocument.load(bytes.slice(0));
    pdfBytes = bytes.slice(0);
    sourceName = file.name || "edited.pdf";
    fileTitle.textContent = sourceName;
    filePath.textContent = `本机文件：${sourceName}`;
    savePath.textContent = "";
    annotations = [];
    history = [];
    selectedId = null;
    page = 1;
    setTool("select");
    await reloadPdfDocument();
    setStatus("PDF 已打开。现在可以进行页面管理、插入替换和页面编辑。");
  } catch (error) {
    console.error(error);
    openPdfFile.value = "";
    setStatus(`打开失败：${error.message || error}`);
  }
}

async function reloadPdfDocument() {
  pdfDocument = await pdfjsLib.getDocument({ data: cloneBytes(pdfBytes) }).promise;
  pages = pdfDocument.numPages;
  page = clamp(page, 1, pages);
  pageNumber.max = pages;
  pageNumber.value = page;
  pageCount.textContent = `/ ${pages}`;
  replaceSourcePage.value = Math.max(1, Number(replaceSourcePage.value) || 1);
  renderPageStrip();
  await renderPage();
}

async function renderPage() {
  if (!pdfDocument) {
    loading.textContent = "请选择 PDF 文件";
    loading.classList.remove("hidden");
    return;
  }
  const serial = ++renderSerial;
  loading.textContent = "正在渲染 PDF...";
  loading.classList.remove("hidden");

  const pdfPage = await pdfDocument.getPage(page);
  if (serial !== renderSerial) return;

  const viewport = pdfPage.getViewport({ scale: zoom * devicePixelRatio });
  const displayViewport = pdfPage.getViewport({ scale: zoom });
  viewportScale = zoom;

  canvas.width = Math.floor(viewport.width);
  canvas.height = Math.floor(viewport.height);
  canvas.style.width = `${displayViewport.width}px`;
  canvas.style.height = `${displayViewport.height}px`;
  layer.style.width = `${displayViewport.width}px`;
  layer.style.height = `${displayViewport.height}px`;

  await pdfPage.render({ canvasContext: ctx, viewport }).promise;
  if (serial !== renderSerial) return;

  pageNumber.value = page;
  renderPageStrip();
  renderAnnotations();
  loading.classList.add("hidden");
}

function renderPageStrip() {
  pageStrip.innerHTML = "";
  for (let index = 1; index <= pages; index += 1) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `page-chip${index === page ? " active" : ""}`;
    button.textContent = index;
    button.title = `跳转到第 ${index} 页`;
    button.addEventListener("click", () => goToPage(index));
    pageStrip.appendChild(button);
  }
}

function renderAnnotations() {
  layer.innerHTML = "";
  for (const item of annotations.filter((candidate) => candidate.page === page)) {
    if (item.type === "pen") {
      renderPen(item);
    } else {
      renderBox(item);
    }
  }
}

function renderBox(item) {
  const node = document.createElement("div");
  node.className = `annotation ${item.type}${item.id === selectedId ? " selected" : ""}`;
  node.dataset.id = item.id;
  node.style.left = `${item.x * viewportScale}px`;
  node.style.top = `${item.y * viewportScale}px`;
  node.style.width = `${item.width * viewportScale}px`;
  node.style.height = `${item.height * viewportScale}px`;

  if (item.type === "text") {
    node.textContent = item.text;
    node.style.color = item.color;
    node.style.fontSize = `${item.fontSize * viewportScale}px`;
    node.style.lineHeight = "1.25";
  }

  if (item.type === "rect") {
    node.style.borderColor = item.color || DEFAULTS.rect.color;
  }

  if (item.type === "image") {
    const img = document.createElement("img");
    img.src = item.dataUrl;
    img.alt = "插入图片";
    node.appendChild(img);
  }

  if (item.id === selectedId && item.type !== "pen") {
    const handle = document.createElement("div");
    handle.className = "resize-handle";
    handle.dataset.resize = "true";
    node.appendChild(handle);
  }

  layer.appendChild(node);
}

function renderPen(item) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.classList.add("annotation", "pen");
  if (item.id === selectedId) svg.classList.add("selected");
  svg.dataset.id = item.id;
  svg.style.left = "0";
  svg.style.top = "0";
  svg.style.width = layer.style.width;
  svg.style.height = layer.style.height;
  svg.setAttribute("viewBox", `0 0 ${parseFloat(layer.style.width)} ${parseFloat(layer.style.height)}`);

  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.classList.add("pen-path");
  path.setAttribute("stroke", item.color);
  path.setAttribute("stroke-width", String(item.lineWidth * viewportScale));
  path.setAttribute("d", pointsToPath(item.points.map((point) => [point[0] * viewportScale, point[1] * viewportScale])));
  svg.appendChild(path);
  layer.appendChild(svg);
}

function setTool(tool) {
  currentTool = tool;
  document.querySelectorAll("[data-tool]").forEach((button) => {
    button.classList.toggle("active", button.dataset.tool === tool);
  });

  const label = toolLabel(tool);
  setStatus(tool === "select" ? "选择对象后可移动、缩放或调整属性。" : `当前工具：${label}。在页面上点击即可添加。`);
}

function handleLayerPointerDown(event) {
  if (!ensurePdfOpen()) return;
  const targetAnnotation = event.target.closest(".annotation");
  const point = eventToPagePoint(event);

  if (targetAnnotation && currentTool === "select") {
    const id = targetAnnotation.dataset.id;
    const item = findAnnotation(id);
    if (!item) return;

    selectAnnotation(id);
    dragState = {
      id,
      resizing: event.target.dataset.resize === "true",
      startX: point.x,
      startY: point.y,
      originX: item.x || 0,
      originY: item.y || 0,
      originWidth: item.width || 0,
      originHeight: item.height || 0,
      originPoints: item.points ? cloneAnnotations(item.points) : null,
    };
    event.preventDefault();
    return;
  }

  if (currentTool === "select") {
    selectAnnotation(null);
    return;
  }

  if (currentTool === "pen") {
    pushHistory(false);
    const item = {
      id: makeId(),
      page,
      type: "pen",
      color: colorValue.value || DEFAULTS.pen.color,
      lineWidth: DEFAULTS.pen.lineWidth,
      points: [[point.x, point.y]],
    };
    annotations.push(item);
    selectedId = item.id;
    drawingState = { id: item.id };
    renderAnnotations();
    return;
  }

  if (currentTool === "image" && !pendingImage) {
    setStatus("请先在左侧选择一张 PNG 或 JPG 图片。");
    return;
  }

  pushHistory(false);
  const item = createAnnotation(currentTool, point);
  annotations.push(item);
  selectAnnotation(item.id);
  setTool("select");
}

function handlePointerMove(event) {
  if (dragState) {
    const point = eventToPagePoint(event);
    const item = findAnnotation(dragState.id);
    if (!item) return;

    const dx = point.x - dragState.startX;
    const dy = point.y - dragState.startY;
    if (item.type === "pen" && dragState.originPoints) {
      item.points = dragState.originPoints.map((candidate) => [candidate[0] + dx, candidate[1] + dy]);
    } else if (dragState.resizing) {
      item.width = Math.max(8, dragState.originWidth + dx);
      item.height = Math.max(8, dragState.originHeight + dy);
    } else {
      item.x = Math.max(0, dragState.originX + dx);
      item.y = Math.max(0, dragState.originY + dy);
    }
    renderAnnotations();
    updatePanel();
    return;
  }

  if (drawingState) {
    const point = eventToPagePoint(event);
    const item = findAnnotation(drawingState.id);
    if (!item) return;
    item.points.push([point.x, point.y]);
    renderAnnotations();
  }
}

function handlePointerUp() {
  dragState = null;
  drawingState = null;
}

function createAnnotation(type, point) {
  const defaults = DEFAULTS[type];
  const base = {
    id: makeId(),
    page,
    type,
    x: point.x,
    y: point.y,
    width: defaults.width,
    height: defaults.height,
  };

  if (type === "text") {
    return {
      ...base,
      text: defaults.text,
      fontSize: Number(fontSize.value) || defaults.fontSize,
      color: colorValue.value || defaults.color,
    };
  }

  if (type === "rect") {
    return { ...base, color: colorValue.value || defaults.color };
  }

  if (type === "image") {
    const width = Math.min(pendingImage.width, 220);
    const height = Math.max(24, width * (pendingImage.height / pendingImage.width));
    return {
      ...base,
      width,
      height,
      imageType: pendingImage.type,
      bytes: pendingImage.bytes.slice(0),
      dataUrl: pendingImage.dataUrl,
    };
  }

  return base;
}

async function prepareImageTool() {
  if (!ensurePdfOpen()) return;
  const file = imageFile.files?.[0];
  if (!file) return;
  if (!["image/png", "image/jpeg"].includes(file.type)) {
    imageFile.value = "";
    pendingImage = null;
    setStatus("目前支持插入 PNG 或 JPG 图片。");
    return;
  }

  const bytes = await file.arrayBuffer();
  const dataUrl = await fileToDataUrl(file);
  const size = await imageSize(dataUrl);
  pendingImage = { bytes, dataUrl, type: file.type, width: size.width, height: size.height };
  setTool("image");
  setStatus(`图片已准备：${file.name}。在页面上点击放置。`);
}

async function inspectInsertFile() {
  const file = insertFile.files?.[0];
  if (!file) return;
  try {
    const doc = await PDFDocument.load(await file.arrayBuffer());
    insertRange.placeholder = `全部，或 1-${doc.getPageCount()}`;
    setStatus(`已选择插入 PDF：${file.name}，共 ${doc.getPageCount()} 页。`);
  } catch (error) {
    insertFile.value = "";
    setStatus(`插入 PDF 读取失败：${error.message || error}`);
  }
}

async function inspectReplaceFile() {
  const file = replaceFile.files?.[0];
  if (!file) return;
  try {
    const doc = await PDFDocument.load(await file.arrayBuffer());
    replaceSourcePage.max = doc.getPageCount();
    replaceSourcePage.value = Math.min(Number(replaceSourcePage.value) || 1, doc.getPageCount());
    setStatus(`已选择替换 PDF：${file.name}，共 ${doc.getPageCount()} 页。`);
  } catch (error) {
    replaceFile.value = "";
    replaceSourcePage.removeAttribute("max");
    setStatus(`替换 PDF 读取失败：${error.message || error}`);
  }
}

async function deleteCurrentPage() {
  if (!ensurePdfOpen()) return;
  if (pages <= 1) {
    setStatus("至少需要保留 1 页，无法继续删除。");
    return;
  }

  pushHistory(true);
  const targetPage = page;
  const pdfDoc = await PDFDocument.load(cloneBytes(pdfBytes));
  pdfDoc.removePage(targetPage - 1);
  pdfBytes = await pdfDoc.save();
  annotations = annotations
    .filter((item) => item.page !== targetPage)
    .map((item) => ({ ...item, page: item.page > targetPage ? item.page - 1 : item.page }));
  page = Math.min(targetPage, pages - 1);
  selectAnnotation(null);
  await reloadPdfDocument();
  setStatus(`已删除第 ${targetPage} 页。`);
}

async function duplicateCurrentPage() {
  if (!ensurePdfOpen()) return;
  pushHistory(true);
  const sourceDoc = await PDFDocument.load(cloneBytes(pdfBytes));
  const order = pageOrder(sourceDoc.getPageCount());
  order.splice(page, 0, page - 1);
  pdfBytes = await rebuildPdfByOrder(sourceDoc, order);
  shiftAnnotationsForInsert(page, 1);
  page += 1;
  await reloadPdfDocument();
  setStatus(`已复制第 ${page - 1} 页到其后方。`);
}

async function moveCurrentPage(direction) {
  if (!ensurePdfOpen()) return;
  const target = page + direction;
  if (target < 1 || target > pages) {
    setStatus(direction < 0 ? "当前页已经是第一页。" : "当前页已经是最后一页。");
    return;
  }

  pushHistory(true);
  const sourceDoc = await PDFDocument.load(cloneBytes(pdfBytes));
  const order = pageOrder(sourceDoc.getPageCount());
  [order[page - 1], order[target - 1]] = [order[target - 1], order[page - 1]];
  pdfBytes = await rebuildPdfByOrder(sourceDoc, order);
  remapAnnotationsByOrder(order);
  page = target;
  await reloadPdfDocument();
  setStatus(`已移动到第 ${page} 页。`);
}

async function rotateCurrentPage(delta) {
  if (!ensurePdfOpen()) return;
  pushHistory(true);
  const pdfDoc = await PDFDocument.load(cloneBytes(pdfBytes));
  const pdfPage = pdfDoc.getPage(page - 1);
  const current = pdfPage.getRotation().angle || 0;
  pdfPage.setRotation(degrees((current + delta + 360) % 360));
  pdfBytes = await pdfDoc.save();
  await reloadPdfDocument();
  setStatus(delta < 0 ? "已向左旋转当前页。" : "已向右旋转当前页。");
}

async function insertBlankPage(position) {
  if (!ensurePdfOpen()) return;
  pushHistory(true);
  const pdfDoc = await PDFDocument.load(cloneBytes(pdfBytes));
  const referencePage = pdfDoc.getPage(Math.min(page - 1, pdfDoc.getPageCount() - 1));
  const size = referencePage.getSize();
  const insertIndex = resolveInsertIndex(position, pdfDoc.getPageCount());

  if (insertIndex >= pdfDoc.getPageCount()) {
    pdfDoc.addPage([size.width, size.height]);
  } else {
    pdfDoc.insertPage(insertIndex, [size.width, size.height]);
  }

  pdfBytes = await pdfDoc.save();
  shiftAnnotationsForInsert(insertIndex, 1);
  page = insertIndex + 1;
  await reloadPdfDocument();
  setStatus(`已插入空白页到第 ${page} 页。`);
}

async function insertPdfPages() {
  if (!ensurePdfOpen()) return;
  const file = insertFile.files?.[0];
  if (!file) {
    setStatus("请先选择要插入的 PDF 文件。");
    return;
  }

  try {
    const sourceBytes = await file.arrayBuffer();
    const sourceDoc = await PDFDocument.load(sourceBytes);
    const indices = parsePageRange(insertRange.value, sourceDoc.getPageCount());
    if (indices.length === 0) {
      setStatus("没有可插入的页码。");
      return;
    }

    pushHistory(true);
    const pdfDoc = await PDFDocument.load(cloneBytes(pdfBytes));
    const insertIndex = resolveInsertIndex(insertPosition.value, pdfDoc.getPageCount());
    const copiedPages = await pdfDoc.copyPages(sourceDoc, indices);
    copiedPages.forEach((copiedPage, offset) => {
      const targetIndex = insertIndex + offset;
      if (targetIndex >= pdfDoc.getPageCount()) {
        pdfDoc.addPage(copiedPage);
      } else {
        pdfDoc.insertPage(targetIndex, copiedPage);
      }
    });

    pdfBytes = await pdfDoc.save();
    shiftAnnotationsForInsert(insertIndex, copiedPages.length);
    page = insertIndex + 1;
    await reloadPdfDocument();
    setStatus(`已从 ${file.name} 插入 ${copiedPages.length} 页。`);
  } catch (error) {
    console.error(error);
    setStatus(`插入失败：${error.message || error}`);
  }
}

async function replaceCurrentPage() {
  if (!ensurePdfOpen()) return;
  const file = replaceFile.files?.[0];
  if (!file) {
    setStatus("请先选择用于替换的 PDF 文件。");
    return;
  }

  try {
    const sourceDoc = await PDFDocument.load(await file.arrayBuffer());
    const sourcePage = clampPage(Number(replaceSourcePage.value), sourceDoc.getPageCount());
    if (!sourcePage) {
      setStatus("替换源页码无效。");
      return;
    }

    pushHistory(true);
    const pdfDoc = await PDFDocument.load(cloneBytes(pdfBytes));
    const [copiedPage] = await pdfDoc.copyPages(sourceDoc, [sourcePage - 1]);
    const targetIndex = page - 1;
    pdfDoc.removePage(targetIndex);
    pdfDoc.insertPage(targetIndex, copiedPage);
    pdfBytes = await pdfDoc.save();

    if (!keepReplaceEdits.checked) {
      annotations = annotations.filter((item) => item.page !== page);
      selectAnnotation(null);
    }

    await reloadPdfDocument();
    setStatus(`已将第 ${page} 页替换为 ${file.name} 的第 ${sourcePage} 页。`);
  } catch (error) {
    console.error(error);
    setStatus(`替换失败：${error.message || error}`);
  }
}

async function rebuildPdfByOrder(sourceDoc, order) {
  const newDoc = await PDFDocument.create();
  const copiedPages = await newDoc.copyPages(sourceDoc, order);
  copiedPages.forEach((copiedPage) => newDoc.addPage(copiedPage));
  return newDoc.save();
}

function shiftAnnotationsForInsert(insertIndex, count) {
  annotations = annotations.map((item) => ({
    ...item,
    page: item.page > insertIndex ? item.page + count : item.page,
  }));
}

function remapAnnotationsByOrder(order) {
  annotations = annotations.map((item) => ({
    ...item,
    page: order.indexOf(item.page - 1) + 1,
  }));
}

function parsePageRange(value, totalPages) {
  const text = value.trim();
  if (!text || ["all", "全部"].includes(text.toLowerCase())) {
    return pageOrder(totalPages);
  }

  const result = [];
  const seen = new Set();
  for (const part of text.split(/[,，]/).map((candidate) => candidate.trim()).filter(Boolean)) {
    const range = part.split(/[-~～]/).map((candidate) => Number(candidate.trim()));
    if (range.length === 1 && Number.isInteger(range[0])) {
      addPageIndex(range[0], totalPages, result, seen);
    } else if (range.length === 2 && Number.isInteger(range[0]) && Number.isInteger(range[1])) {
      const start = Math.min(range[0], range[1]);
      const end = Math.max(range[0], range[1]);
      for (let index = start; index <= end; index += 1) {
        addPageIndex(index, totalPages, result, seen);
      }
    } else {
      throw new Error(`无法识别页码范围：${part}`);
    }
  }
  return result;
}

function addPageIndex(pageNumberValue, totalPages, result, seen) {
  if (pageNumberValue < 1 || pageNumberValue > totalPages) {
    throw new Error(`页码 ${pageNumberValue} 超出范围 1-${totalPages}`);
  }
  const zeroBased = pageNumberValue - 1;
  if (!seen.has(zeroBased)) {
    seen.add(zeroBased);
    result.push(zeroBased);
  }
}

function resolveInsertIndex(position, pageCountValue) {
  if (position === "before") return page - 1;
  if (position === "after") return page;
  return pageCountValue;
}

function updatePanel() {
  const item = findAnnotation(selectedId);
  textValue.disabled = !item || item.type !== "text";
  fontSize.disabled = !item || item.type !== "text";
  colorValue.disabled = !item || !["text", "rect", "pen"].includes(item.type);
  widthValue.disabled = !item || item.type === "pen";
  heightValue.disabled = !item || item.type === "pen";

  if (!item) {
    textValue.value = "";
    return;
  }

  textValue.value = item.text || "";
  fontSize.value = item.fontSize || 16;
  colorValue.value = item.color || "#111827";
  widthValue.value = Math.round(item.width || 0);
  heightValue.value = Math.round(item.height || 0);
}

function updateSelectedFromPanel() {
  const item = findAnnotation(selectedId);
  if (!item) return;
  if (!item._panelEditing) {
    pushHistory(false);
    item._panelEditing = true;
    window.setTimeout(() => {
      if (item) delete item._panelEditing;
    }, 200);
  }

  if (item.type === "text") {
    item.text = textValue.value;
    item.fontSize = Number(fontSize.value) || item.fontSize;
    item.color = colorValue.value || item.color;
  }
  if (item.type === "rect") {
    item.color = colorValue.value || item.color;
  }
  if (item.type !== "pen") {
    item.width = Math.max(8, Number(widthValue.value) || item.width);
    item.height = Math.max(8, Number(heightValue.value) || item.height);
  }
  renderAnnotations();
}

function deleteSelected() {
  if (!selectedId) return;
  pushHistory(false);
  annotations = annotations.filter((item) => item.id !== selectedId);
  selectAnnotation(null);
  setStatus("已删除选中的编辑对象。");
}

async function undo() {
  const previous = history.pop();
  if (!previous) return;
  annotations = cloneAnnotations(previous.annotations);
  selectedId = null;
  if (previous.pdfBytes) {
    pdfBytes = previous.pdfBytes.slice(0);
    page = previous.page;
    await reloadPdfDocument();
  } else {
    page = previous.page;
    renderAnnotations();
    renderPageStrip();
  }
  updatePanel();
  setStatus("已撤销上一步。");
}

async function goToPage(nextPage) {
  if (!ensurePdfOpen()) return;
  if (!Number.isFinite(nextPage)) return;
  page = clamp(Math.round(nextPage), 1, pages);
  selectedId = null;
  await renderPage();
  updatePanel();
}

function pushHistory(includePdf) {
  history.push({
    annotations: cloneAnnotations(annotations),
    page,
    pdfBytes: includePdf ? cloneBytes(pdfBytes) : null,
  });
  if (history.length > MAX_HISTORY) history.shift();
}

async function buildEditedPdf() {
  if (!pdfBytes) throw new Error("请先打开 PDF 文件");
  if (annotations.length === 0) {
    return cloneBytes(pdfBytes);
  }

  const pdfDoc = await PDFDocument.load(cloneBytes(pdfBytes));
  let embeddedFont = null;

  for (const item of annotations) {
    const pdfPage = pdfDoc.getPage(item.page - 1);
    if (!pdfPage) continue;
    const { height } = pdfPage.getSize();

    if (item.type === "whiteout") {
      pdfPage.drawRectangle({
        x: item.x,
        y: height - item.y - item.height,
        width: item.width,
        height: item.height,
        color: rgb(1, 1, 1),
      });
    }

    if (item.type === "highlight") {
      pdfPage.drawRectangle({
        x: item.x,
        y: height - item.y - item.height,
        width: item.width,
        height: item.height,
        color: rgb(1, 0.88, 0.16),
        opacity: 0.45,
      });
    }

    if (item.type === "rect") {
      const color = hexToRgb(item.color || DEFAULTS.rect.color);
      pdfPage.drawRectangle({
        x: item.x,
        y: height - item.y - item.height,
        width: item.width,
        height: item.height,
        borderColor: rgb(color.r, color.g, color.b),
        borderWidth: 1.5,
      });
    }

    if (item.type === "text") {
      if (!embeddedFont) {
        embeddedFont = await getEditorFont(pdfDoc);
      }
      const color = hexToRgb(item.color || DEFAULTS.text.color);
      const lines = String(item.text || "").split("\n");
      const lineHeight = item.fontSize * 1.25;
      lines.forEach((line, index) => {
        pdfPage.drawText(line, {
          x: item.x,
          y: height - item.y - item.fontSize - index * lineHeight,
          size: item.fontSize,
          font: embeddedFont,
          color: rgb(color.r, color.g, color.b),
          maxWidth: item.width,
        });
      });
    }

    if (item.type === "image") {
      const imageBytes = new Uint8Array(item.bytes);
      const image = item.imageType === "image/png" ? await pdfDoc.embedPng(imageBytes) : await pdfDoc.embedJpg(imageBytes);
      pdfPage.drawImage(image, {
        x: item.x,
        y: height - item.y - item.height,
        width: item.width,
        height: item.height,
      });
    }

    if (item.type === "pen" && item.points.length > 1) {
      const color = hexToRgb(item.color || DEFAULTS.pen.color);
      for (let index = 1; index < item.points.length; index += 1) {
        const [x1, y1] = item.points[index - 1];
        const [x2, y2] = item.points[index];
        pdfPage.drawLine({
          start: { x: x1, y: height - y1 },
          end: { x: x2, y: height - y2 },
          thickness: item.lineWidth,
          color: rgb(color.r, color.g, color.b),
        });
      }
    }
  }

  return pdfDoc.save();
}

async function getEditorFont(pdfDoc) {
  if (fontkit && cjkFontAvailable) {
    try {
      if (!cjkFontBytes) {
        const fontResponse = await fetch(cjkFontUrl);
        if (!fontResponse.ok) throw new Error("font fetch failed");
        cjkFontBytes = await fontResponse.arrayBuffer();
      }
      pdfDoc.registerFontkit(fontkit);
      return await pdfDoc.embedFont(cjkFontBytes, { subset: true });
    } catch (error) {
      console.warn("Chinese font embedding failed, falling back to Helvetica.", error);
    }
  }
  return pdfDoc.embedFont(StandardFonts.Helvetica);
}

async function downloadEditedPdf() {
  if (!ensurePdfOpen()) return;
  try {
    setStatus("正在生成下载文件...");
    const bytes = await buildEditedPdf();
    downloadBlob(toPdfBlob(bytes), editedFileName());
    setStatus("已生成下载副本。");
  } catch (error) {
    console.error(error);
    setStatus(`导出失败：${error.message || error}`);
  }
}

async function saveEditedPdf() {
  if (!ensurePdfOpen()) return;

  const fileName = editedFileName();
  try {
    setStatus("正在快速保存到本地输出目录...");
    await yieldToBrowser();
    const bytes = await buildEditedPdf();
    assertPdfBytes(bytes);
    const blob = toPdfBlob(bytes);
    const result = await saveViaServer(blob, fileName);
    savePath.textContent = `已保存：${result.path}`;
    setStatus(`快速保存完成，共 ${formatBytes(result.bytes || blob.size)}。`);
  } catch (error) {
    console.error(error);
    try {
      setStatus("快速保存失败，正在改用浏览器下载...");
      await yieldToBrowser();
      const bytes = await buildEditedPdf();
      assertPdfBytes(bytes);
      const blob = toPdfBlob(bytes);
      downloadBlob(blob, fileName);
      savePath.textContent = "";
      setStatus(`已改为浏览器下载，共 ${formatBytes(blob.size)}。`);
    } catch (downloadError) {
      console.error(downloadError);
      setStatus(`保存失败：${downloadError.message || downloadError}`);
    }
  }
}

async function saveAsEditedPdf() {
  if (!ensurePdfOpen()) return;

  const fileName = editedFileName();
  try {
    setStatus("正在生成编辑后的 PDF，随后会弹出保存窗口...");
    await yieldToBrowser();
    const bytes = await buildEditedPdf();
    assertPdfBytes(bytes);
    const blob = toPdfBlob(bytes);
    setStatus("请选择输出文件夹和文件名...");
    await yieldToBrowser();
    const result = await saveViaServerDialog(blob, fileName);
    if (result.cancelled) {
      setStatus("已取消保存。");
      return;
    }
    savePath.textContent = `已保存：${result.path}`;
    setStatus(`已保存到你选择的位置，共 ${formatBytes(result.bytes || blob.size)}。`);
  } catch (error) {
    console.error(error);
    try {
      setStatus("选择位置保存失败，正在改用浏览器下载...");
      await yieldToBrowser();
      const bytes = await buildEditedPdf();
      const blob = toPdfBlob(bytes);
      downloadBlob(blob, fileName);
      savePath.textContent = "";
      setStatus(`已改为浏览器下载，共 ${formatBytes(blob.size)}。`);
    } catch (downloadError) {
      console.error(downloadError);
      setStatus(`保存失败：${downloadError.message || downloadError}`);
    }
  }
}

function eventToPagePoint(event) {
  const rect = layer.getBoundingClientRect();
  return {
    x: (event.clientX - rect.left) / viewportScale,
    y: (event.clientY - rect.top) / viewportScale,
  };
}

function selectAnnotation(id) {
  selectedId = id;
  renderAnnotations();
  updatePanel();
}

function findAnnotation(id) {
  return annotations.find((item) => item.id === id);
}

async function safeJson(response) {
  try {
    return await response.json();
  } catch {
    return {};
  }
}

async function saveViaServer(blob, fileName) {
  const response = await fetch(`save?name=${encodeURIComponent(fileName)}`, {
    method: "POST",
    headers: { "Content-Type": "application/pdf" },
    body: blob,
  });
  const result = await safeJson(response);
  if (!response.ok || !result.ok) {
    throw new Error(result.error || `保存失败，HTTP ${response.status}`);
  }
  return result;
}

async function saveViaServerDialog(blob, fileName) {
  const response = await fetch(`save-as?name=${encodeURIComponent(fileName)}`, {
    method: "POST",
    headers: { "Content-Type": "application/pdf" },
    body: blob,
  });
  const result = await safeJson(response);
  if (result.cancelled) return result;
  if (!response.ok || !result.ok) {
    throw new Error(result.error || `保存失败，HTTP ${response.status}`);
  }
  return result;
}

function assertPdfBytes(bytes) {
  if (!bytes || bytes.length < 10) {
    throw new Error("生成的 PDF 为空，已取消保存。");
  }
  if (bytes[0] !== 0x25 || bytes[1] !== 0x50 || bytes[2] !== 0x44 || bytes[3] !== 0x46) {
    throw new Error("生成结果不是有效 PDF，已取消保存。");
  }
}

function toPdfBlob(bytes) {
  return new Blob([bytes], { type: "application/pdf" });
}

function downloadBlob(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
    link.remove();
  }, 1000);
}

function yieldToBrowser() {
  return new Promise((resolve) => {
    requestAnimationFrame(() => window.setTimeout(resolve, 0));
  });
}

function formatBytes(value) {
  if (!Number.isFinite(value)) return "";
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / 1024 / 1024).toFixed(2)} MB`;
}

function ensurePdfOpen() {
  if (pdfDocument && pdfBytes) return true;
  setStatus("请先点击顶部“打开 PDF”选择一个本机 PDF 文件。");
  return false;
}

function editedFileName() {
  return `${sourceName.replace(/\.pdf$/i, "")}_edited.pdf`;
}

function cloneBytes(value) {
  return value.slice(0);
}

function cloneAnnotations(value) {
  return structuredClone(value);
}

function pageOrder(count) {
  return Array.from({ length: count }, (_, index) => index);
}

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

function clampPage(value, maxPage) {
  if (!Number.isFinite(value) || value < 1 || value > maxPage) return null;
  return Math.round(value);
}

function makeId() {
  return `a${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

function pointsToPath(points) {
  if (points.length === 0) return "";
  const [first, ...rest] = points;
  return `M ${first[0]} ${first[1]} ${rest.map((point) => `L ${point[0]} ${point[1]}`).join(" ")}`;
}

function hexToRgb(hex) {
  const value = hex.replace("#", "");
  const full = value.length === 3 ? value.split("").map((char) => char + char).join("") : value;
  const number = parseInt(full, 16);
  return {
    r: ((number >> 16) & 255) / 255,
    g: ((number >> 8) & 255) / 255,
    b: (number & 255) / 255,
  };
}

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

function imageSize(dataUrl) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
    img.onerror = reject;
    img.src = dataUrl;
  });
}

function toolLabel(tool) {
  return {
    select: "选择",
    text: "文字",
    image: "图片",
    whiteout: "白色遮盖",
    highlight: "高亮",
    rect: "矩形框",
    pen: "画笔",
  }[tool] || tool;
}

function setStatus(message) {
  statusText.textContent = message;
}
