# Registro de cambios (CHANGELOG)

Cambios del módulo de **búsqueda semántica** de BienPDF Reader (fork de Mozilla PDF.js, licencia Apache 2.0).
Autor: Jhon Jairo Sandoval Leon. Rama: `feature/busqueda-semantica`.

## [0.1.0] - 2026-12-04

### Agregado
- Módulo `web/semantic-search/semantic-search.js`: búsqueda por significado dentro del PDF abierto.
- Botón flotante "Búsqueda semántica" con panel de búsqueda, barra de progreso y lista de resultados con página y porcentaje de parecido.
- Extracción del texto de cada página con `getTextContent()` y división en fragmentos de unos 500 caracteres.
- Vectores (embeddings) en el navegador con Transformers.js y el modelo multilingüe `Xenova/paraphrase-multilingual-MiniLM-L12-v2`, sin enviar datos a ningún servidor.
- Almacenamiento del índice en IndexedDB (base `bienpdf-semantic`, almacén `indices`), identificado por la huella del PDF. Cada documento se indexa una sola vez.
- Búsqueda con similitud coseno y navegación al hacer clic en un resultado.
- Páginas de prueba de cada fase: `prueba-modelo.html`, `extraer-texto.html`, `indexar.html`, `guardar.html`, `buscar.html`, y el PDF de ejemplo `prueba.pdf`.
- Documentación del módulo: `README.md` y este `CHANGELOG.md`.

### Cambiado
- `web/viewer.html`: se agregó una sola línea que carga el módulo (`<script src="semantic-search/semantic-search.js" type="module"></script>`). No se modificó ningún otro archivo original de PDF.

### Corregido
- Los fragmentos con texto ilegible (por ejemplo, letras raras de gráficos con codificación de fuente extraña) se descartan al indexar, para que no aparezcan como resultados.
- La clave del índice cambió a `huella + "-v2"` para que los PDF indexados antes de la corrección se vuelvan a indexar con el filtro nuevo.

### Pruebas
- Búsqueda en español sobre un texto en inglés (artículo técnico de 14 páginas): resultados relevantes, parecido 0.590.
- Consulta sin relación con el documento: parecidos bajos (≈0.21).
- "Caperucita Roja" (2 páginas): "animal peligroso que vive en el bosque" encuentra los fragmentos del lobo (0.352, 0.343, 0.322).
- "El mago de Oz" (95 páginas): indexación completa en 1 min 3 s; primer resultado con parecido 0.748 (escena del ciclón).
- Persistencia: al cerrar y reabrir el visor, el índice guardado responde sin volver a indexar.