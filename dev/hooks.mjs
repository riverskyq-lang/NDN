// Подменяет импорт '@netlify/blobs' на локальную заглушку (подключается через register.mjs).
export async function resolve(specifier, context, next) {
  if (specifier === '@netlify/blobs') return { url: new URL('./blobs-mock.mjs', import.meta.url).href, shortCircuit: true };
  return next(specifier, context);
}
