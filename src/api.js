import axios from "axios";

const api = axios.create({
  baseURL: "/api",
});

const CHUNK_SIZE = 4 * 1024 * 1024; // 4 MB — safely below reverse-proxy body limits

export const uploadFile = async (file, onProgress) => {
  if (file.size <= CHUNK_SIZE) {
    const formData = new FormData();
    formData.append("file", file);

    return api.post("/upload", formData, {
      onUploadProgress: (evt) => {
        if (onProgress && evt.total) {
          onProgress(Math.round((evt.loaded * 100) / evt.total));
        }
      },
    });
  }

  const totalChunks = Math.ceil(file.size / CHUNK_SIZE);

  const initRes = await api.post("/upload/init", {
    filename: file.name,
    size: file.size,
    mimeType: file.type || "application/octet-stream",
    totalChunks,
  });

  const { uploadId } = initRes.data;
  let uploadedBytes = 0;

  for (let chunkIndex = 0; chunkIndex < totalChunks; chunkIndex++) {
    const start = chunkIndex * CHUNK_SIZE;
    const end = Math.min(start + CHUNK_SIZE, file.size);
    const blob = file.slice(start, end);

    const formData = new FormData();
    formData.append("uploadId", uploadId);
    formData.append("chunkIndex", String(chunkIndex));
    formData.append("chunk", blob, file.name);

    await api.post("/upload/chunk", formData, {
      onUploadProgress: (evt) => {
        if (onProgress && evt.total) {
          const chunkLoaded = (evt.loaded / evt.total) * (end - start);
          const pct = Math.min(
            99,
            Math.round(((uploadedBytes + chunkLoaded) * 100) / file.size)
          );
          onProgress(pct);
        }
      },
    });

    uploadedBytes += end - start;
    if (onProgress) {
      onProgress(Math.min(99, Math.round((uploadedBytes * 100) / file.size)));
    }
  }

  const completeRes = await api.post("/upload/complete", { uploadId });
  if (onProgress) onProgress(100);
  return completeRes;
};

export const verifyCode = (code) => api.get(`/verify/${code}`);

export const downloadByCode = (code) => `/api/download/code/${code}`;

export default api;
