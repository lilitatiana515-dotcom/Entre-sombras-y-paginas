const assert = require("node:assert/strict");
const test = require("node:test");
const catalogo = require("../libros.json");
const { rankBooksWithTensorflow } = require("../recommendation-engine");

const librosPrueba = [
  { id: 1, titulo: "Lectura reconfortante", animo: "Triste, cansado", efecto: "Reconfortante, risas" },
  { id: 2, titulo: "Aventura intensa", animo: "Aburrido", efecto: "Adrenalina, tensión" },
  { id: 3, titulo: "Misterio", animo: "Curioso", efecto: "Suspenso, misterio" },
  { id: 4, titulo: "Romance", animo: "Nostálgico", efecto: "Calidez, ternura" },
  { id: 5, titulo: "Historia triste", animo: "Triste", efecto: "Melancolía" }
];

test("TensorFlow prioriza el libro que encaja con el estado y el efecto elegidos", async () => {
  const recomendados = await rankBooksWithTensorflow(librosPrueba, "Triste", "Reconfortado");

  assert.equal(recomendados[0].id, 1);
});

test("TensorFlow limita los resultados y rechaza estados desconocidos", async () => {
  const recomendados = await rankBooksWithTensorflow(librosPrueba, "Triste", "Reconfortado", 3);

  assert.equal(recomendados.length, 3);
  assert.deepEqual(new Set(recomendados.map(libro => libro.id)).size, 3);
  await assert.rejects(
    rankBooksWithTensorflow(librosPrueba, "Desconocido", "Reconfortado"),
    /no es válido/
  );
});

test("TensorFlow acepta estados con tilde del formulario y usa el catálogo completo", async () => {
  const recomendados = await rankBooksWithTensorflow(catalogo, "Nostálgico", "Intrigado");

  assert.equal(recomendados.length, 4);
  assert.ok(recomendados.every(libro => catalogo.some(obra => obra.id === libro.id)));
});
