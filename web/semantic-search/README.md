# Búsqueda semántica para ApexPDF Reader

Módulo de ApexPDF Reader (fork de Mozilla PDF.js) que permite buscar dentro de un PDF por **significado** y no solo por palabras exactas. Por ejemplo, la frase "animal peligroso que vive en el bosque" encuentra el fragmento donde aparece el lobo, aunque ese texto no contenga esas palabras.

Autor del módulo: Jhon Jairo Sandoval Leon.

## Cómo funciona

1. Al hacer la primera búsqueda en un documento, el módulo extrae el texto de cada página con `getTextContent()` de PDF.js.
2. Divide el texto en fragmentos de unos 500 caracteres, cortados en límites de palabra.
3. Descarta los fragmentos que tienen poco texto legible (por ejemplo, letras sueltas que salen de los gráficos).
4. Convierte cada fragmento en un vector de 384 números con el modelo `Xenova/paraphrase-multilingual-MiniLM-L12-v2`, usando Transformers.js directamente en el navegador.
5. Guarda los fragmentos y sus vectores en **IndexedDB** (base `bienpdf-semantic`, almacén `indices`), identificados por la huella (fingerprint) del PDF. Cada PDF se indexa una sola vez.
6. Al buscar, convierte la pregunta en un vector y calcula la **similitud coseno** con todos los fragmentos. Muestra los 5 más parecidos.
7. Al hacer clic en un resultado, el visor salta a esa página.

Todo se procesa en el navegador del usuario: no se envía el contenido de los PDF a ningún servidor.

## Uso

1. Abrir el visor (`web/viewer.html`) y cargar un PDF.
2. Pulsar el botón **Búsqueda semántica** (abajo a la derecha).
3. Escribir una idea o pregunta y pulsar Enter o **Buscar**.
4. Hacer clic en un resultado para ir a su página.

La primera búsqueda sobre un PDF nuevo indexa el documento y muestra una barra de progreso. Las siguientes búsquedas sobre ese mismo PDF son inmediatas, incluso después de cerrar y reabrir el visor.

## Archivos

- `semantic-search.js`: el módulo completo (interfaz, indexación, base de datos y búsqueda).
- `prueba-modelo.html`, `extraer-texto.html`, `indexar.html`, `guardar.html`, `buscar.html`: páginas de prueba de cada fase del desarrollo.
- `prueba.pdf`: cuento corto "Caperucita Roja" (2 páginas) para probar.

Cambio mínimo en el código original: una línea en `web/viewer.html` que carga el módulo:

    <script src="semantic-search/semantic-search.js" type="module"></script>

## Requisitos

- Navegador moderno con soporte de IndexedDB y módulos ES.
- Conexión a internet la primera vez, para descargar Transformers.js (desde jsDelivr) y el modelo. Después el navegador los guarda en caché.

## Resultados de pruebas

| Documento | Consulta | Resultado |
|---|---|---|
| Caperucita Roja (2 páginas) | "animal peligroso que vive en el bosque" | Primeros resultados: fragmentos del lobo (parecido 0.352, 0.343, 0.322) |
| Caperucita Roja (2 páginas) | "la niña lleva comida a su abuela enferma" | Primer resultado 0.526 (la mamá prepara la cesta para la abuela) |
| El mago de Oz (95 páginas) | "una casa arrastrada por el viento hasta un país lejano" | Primer resultado 0.748 (página 4, el ciclón); indexación completa en 1 min 3 s |
| Artículo técnico en inglés (14 páginas) | "resultados de rendimiento y velocidad" (en español) | Resultados relevantes en inglés (parecido 0.590): búsqueda entre idiomas |
| Artículo técnico en inglés (14 páginas) | "receta de empanadas colombianas" | Parecidos bajos (≈0.21): el sistema distingue lo que no tiene relación |

## Limitaciones

- Solo funciona con PDF que contienen texto real. Los PDF escaneados (solo imágenes) no tienen texto que indexar.
- El texto dentro de gráficos con codificación de fuente extraña se descarta.
- La primera indexación de un PDF largo puede tardar (95 páginas: aproximadamente 1 minuto).

## Licencia

Este módulo forma parte de ApexPDF Reader y se distribuye bajo la licencia Apache 2.0, igual que PDF.js.