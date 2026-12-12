# Guía para aprender y defender este proyecto

Esta guía es para ti, José. Explica qué hace cada flujo, por qué está hecho así y cómo contarlo
en una entrevista técnica. Léela con n8n abierto al lado.

## 1. La idea en una frase

Un negocio recibe clientes por un formulario y preguntas por un chat. Estos flujos de n8n guardan
cada cliente en monday.com sin duplicarlo, usan IA para decir qué tan bueno es, responden preguntas
con los documentos del negocio y, cada lunes, mandan un reporte con números reales.

## 2. Conceptos que debes dominar

- **Webhook:** una URL que recibe datos. El formulario hace un POST y el flujo arranca.
- **Item:** n8n pasa los datos como una lista de items; cada uno tiene `json`. Del webhook, lo que
  mandó el formulario está en `$json.body`.
- **Expresión:** `{{ ... }}` en un campo. Ejemplo: `{{ $json.status }}`.
- **Credencial:** donde n8n guarda llaves y tokens cifrados. Nunca van escritos dentro de un nodo.
- **Sub-workflow:** un flujo que otros llaman, como una función. Aquí, `10 · Notify team`.
- **Error workflow:** un flujo que n8n ejecuta solo cuando otro falla. Aquí, `00 · Error handler`.
- **Idempotencia:** si el mismo formulario llega dos veces, el resultado es el mismo que si llegara
  una vez. Por eso buscamos el email en monday.com antes de crear.
- **Salida estructurada (JSON schema):** le pedimos a Claude un JSON con campos fijos. Así el flujo
  puede leer la respuesta sin adivinar.
- **Guardrails:** código que revisa lo que dijo la IA antes de usarlo.

## 3. Flujo 01: entrada de clientes, paso a paso

1. **Lead form webhook:** recibe el formulario. Pide el encabezado `X-Webhook-Secret`; sin él responde
   403, así nadie de afuera puede llenar tu tablero.
2. **Validate & normalize:** limpia espacios, pasa el email a minúsculas y revisa nombre, email y mensaje.
   Si el campo escondido `website` viene lleno, es un bot (eso se llama *honeypot*).
3. **Validation result (Switch):** tres salidas. Inválido → 422 con los campos que fallaron. Bot → 200
   tranquilo, para que el bot no sepa que lo detectamos. Válido → sigue.
4. **Find duplicate in monday:** busca el email en el tablero. Si ya existe, responde "duplicate" y no crea nada.
5. **Classify with Claude:** manda el mensaje a Claude con un JSON schema: categoría, puntaje de 0 a 100,
   resumen e idioma. El mensaje del cliente va dentro de `<lead>` y el prompt dice que nunca siga
   instrucciones escritas ahí (defensa contra *prompt injection*).
6. **Apply guardrails:** revisa la respuesta. Si Claude falló, no devolvió JSON, inventó una categoría
   o dio un puntaje fuera de rango, el cliente va a **review**. Si dice "spam", también va a review:
   la IA nunca borra un cliente.
7. **Create monday item:** crea el item. Ojo: monday responde errores con código 200, así que el
   código revisa el cuerpo de la respuesta, no solo el código.
8. **Route by priority:** hot (75 o más) y review avisan al equipo; warm y cold solo se guardan.
9. **Respond 201 created:** responde al formulario con la ruta y el id del item.

## 4. Flujo 02: soporte con hand-off

Le pregunta al Goru Asistente (tu proyecto RAG). Si la respuesta trae fuentes, la devuelve. Si no trae
fuentes (la pregunta no está en los documentos) o el asistente está caído, crea un item "handoff" en
monday.com y avisa al equipo. Así el cliente nunca recibe una respuesta inventada.

## 5. Flujo 03: reporte semanal

Corre cada lunes a las 8:00 hora de El Salvador, o cuando llamas su webhook. monday.com entrega los
items por páginas; el flujo pide una página, revisa si hay `cursor` y vuelve a pedir hasta terminar
(un ciclo). Después calcula los números en código: total, nuevos de la semana, por estado, puntaje
promedio y porcentaje de calientes. Claude solo escribe el resumen con esos números. Si Claude falla,
el reporte sale igual, sin el resumen.

## 6. Cómo se prueba (esto impresiona en entrevistas)

- La lógica de los nodos Code está en `src/` y tiene 15 pruebas unitarias.
- `scripts/build.mjs` arma los JSON de n8n desde ese código, así lo que corre en n8n es lo que se probó.
- La prueba completa levanta un n8n real, importa los flujos, los apunta a servicios falsos (Claude,
  monday.com, el chat y el asistente) y revisa 14 casos: con y sin secreto, caliente, duplicado,
  inválido, bot, frío, Claude caído, respuesta que no es JSON, spam, monday caído (llega la alerta),
  soporte respondido, soporte a persona y reporte con varias páginas.
- GitHub Actions corre todo en cada push.

## 7. Tu explicación de un minuto

"Construí en n8n un sistema de entrada de clientes para un estudio. Un webhook protegido recibe el
formulario, valida y normaliza, y busca el email en monday.com para no duplicar. Claude califica el
lead con salida estructurada y luego mi código revisa la respuesta: si la IA falla o duda, el lead va
a una cola de revisión, nunca se pierde. Hay un flujo de soporte que responde con RAG o pasa a una
persona, un reporte semanal con paginación y KPIs, un sub-workflow de notificaciones y un error
workflow global. La lógica está en módulos de JavaScript con pruebas, y una prueba end-to-end corre
los flujos en un n8n real en cada push."

## 8. Preguntas que te pueden hacer

- **¿Qué pasa si el formulario llega dos veces?** Busco el email antes de crear; la segunda vez responde
  "duplicate". Para volumen alto agregaría un candado o un data store con la llave del evento.
- **¿Y si la API de Claude se cae?** Tres reintentos con espera. Si sigue fallando, la salida de error
  del nodo va a los guardrails y el lead entra a review.
- **¿Cómo evitas que la IA invente?** Salida con JSON schema, lista cerrada de categorías, validación en
  código y, en soporte, solo respondo si el asistente trae fuentes.
- **¿Dónde guardas las llaves?** En credenciales de n8n. En el repositorio no hay ningún secreto.
- **¿Cómo te enteras de un error?** El error workflow manda flujo, nodo, error y enlace a la ejecución.
  No manda datos del cliente.
- **¿Por qué nodos Code y no solo nodos visuales?** La lógica en código se puede probar y revisar; lo
  visual queda para entradas, salidas y rutas.
- **¿Por qué HTTP Request y no un nodo de IA?** Control total del JSON schema, del `effort` y de los
  encabezados, sin instalar nodos de terceros.

## 9. Ejercicios para que lo domines

1. Importa los 5 flujos en tu n8n y sigue un lead caliente nodo por nodo en la pestaña Executions.
2. Cambia el umbral de "hot" de 75 a 80 en `src/lead.js`, corre `npm run build` y `npm test`, y explica qué cambió.
3. Agrega una categoría nueva, por ejemplo `video`, en el schema y en los guardrails, con su prueba.
4. Cambia el canal de avisos de Slack a correo tocando solo `10 · Notify team`.
5. Rompe algo a propósito (un token malo) y mira cómo llega la alerta del error workflow.
