"""Contenido de «Aprende hoy»: una píldora diaria y un cuestionario corto.

Todo está escrito aquí (sin IA ni internet), así no gasta ninguna API. Cada día se elige
una píldora y 5 preguntas de forma fija según la fecha: el mismo día siempre muestra lo mismo.
"""

from __future__ import annotations

import random
from datetime import date

# (tema, título, texto)
PILDORAS = [
    ("Hábitos", "Si … entonces …",
     "Decir «si termino de almorzar, entonces repaso 10 minutos» funciona mejor que «voy a repasar más». "
     "Los planes con un momento concreto se cumplen bastante más que las buenas intenciones sueltas."),
    ("Hábitos", "Pégalo a algo que ya haces",
     "Engancha el hábito nuevo a uno que ya tienes: «después de lavarme los dientes, leo una página». "
     "El hábito viejo funciona como recordatorio."),
    ("Hábitos", "Un día malo no borra nada",
     "En un estudio clásico (Lally, 2010) faltar un día no cambió de forma notable la formación del hábito. "
     "Lo que importa es no faltar dos veces seguidas."),
    ("Hábitos", "Hazlo ridículamente fácil",
     "Cuando tengas poca energía, haz la versión mínima: una flexión, una página, un ejercicio. "
     "Mantener la cadena vale más que hacerlo perfecto."),
    ("Hábitos", "66 días, no 21",
     "El promedio para que algo se vuelva automático fue de unos 66 días, con mucha variación entre personas. "
     "Si a las tres semanas aún cuesta, es normal."),
    ("Estudio", "Recordar es estudiar",
     "Cerrar el cuaderno y tratar de explicar el tema de memoria (práctica de recuperación) fija más "
     "que releer o subrayar."),
    ("Estudio", "Mejor repartido",
     "Estudiar 4 sesiones de 1 hora en días distintos rinde más que 4 horas seguidas la noche antes. "
     "A eso se le llama práctica espaciada."),
    ("Estudio", "Mezcla los ejercicios",
     "Alternar tipos de problemas (intercalado) cuesta más en el momento, pero te prepara mejor para el examen, "
     "donde no te dicen qué fórmula toca."),
    ("Estudio", "La técnica Feynman",
     "Explica el tema como si se lo contaras a alguien de 12 años. Donde te trabes, ahí está lo que no entiendes."),
    ("Estudio", "El celular en otra habitación",
     "Solo tener el celular a la vista, aunque esté boca abajo, puede bajar tu concentración. Sácalo del cuarto."),
    ("Estudio", "Bloques de 25 minutos",
     "La técnica Pomodoro: 25 minutos de una sola tarea y 5 de descanso. Cada 4 bloques, un descanso largo."),
    ("Estudio", "Dormir también es estudiar",
     "Mientras duermes, el cerebro consolida lo aprendido. Trasnochar antes del examen suele salir caro."),
    ("Finanzas", "Págate primero",
     "Apenas recibes dinero, separa una parte para ahorro antes de gastar. Lo que queda es lo que puedes gastar."),
    ("Finanzas", "El fondo de emergencia",
     "Una meta común es juntar de 3 a 6 meses de gastos básicos para imprevistos, en un lugar fácil de sacar."),
    ("Finanzas", "El interés compuesto",
     "Ganar intereses sobre los intereses hace que el ahorro crezca cada vez más rápido. El tiempo es tu mejor aliado."),
    ("Finanzas", "La regla 50/30/20",
     "Una guía simple: 50 % para necesidades, 30 % para gustos y 20 % para ahorro o deudas. Ajústala a tu realidad."),
    ("Finanzas", "TCEA, no solo la tasa",
     "En Perú, para comparar créditos mira la TCEA (Tasa de Costo Efectivo Anual): incluye comisiones y seguros."),
    ("Finanzas", "Los gastos hormiga",
     "Un café o un snack diario parecen poco, pero sumados al mes pueden ser mucho. Anótalos una semana y mira."),
    ("Economía", "Costo de oportunidad",
     "El verdadero costo de algo es lo mejor que dejas de hacer por elegirlo. Una hora de TikTok también cuesta."),
    ("Economía", "Correlación no es causalidad",
     "Que dos cosas suban juntas no prueba que una cause la otra. Puede haber una tercera variable detrás."),
    ("Economía", "La inflación",
     "Si los precios suben 3 % al año y tu ahorro no gana nada, cada año compras un poco menos con el mismo dinero."),
    ("Economía", "Ley de rendimientos decrecientes",
     "La quinta hora seguida de estudio rinde menos que la primera. Por eso conviene descansar y repartir."),
    ("Salud", "Camina después de comer",
     "Una caminata corta después de comer ayuda a controlar el azúcar en la sangre y a despejar la mente."),
    ("Salud", "Agua antes que café",
     "Un vaso de agua al despertar es un hábito fácil de enganchar al inicio del día."),
    ("Salud", "La regla 20-20-20",
     "Cada 20 minutos frente a la pantalla, mira algo a unos 6 metros (20 pies) durante 20 segundos."),
    ("Salud", "Pantallas fuera de la cama",
     "La luz y los videos antes de dormir retrasan el sueño. Deja el celular lejos de la cama 30 minutos antes."),
    ("Mente", "Ponle nombre",
     "Escribir qué sientes («estoy ansioso por el examen») ayuda a bajar la intensidad de la emoción."),
    ("Mente", "Tres cosas buenas",
     "Anotar en la noche tres cosas que salieron bien entrena a tu mente a notar lo positivo."),
    ("Productividad", "Come la rana",
     "Haz primero la tarea que más te cuesta. El resto del día se siente más liviano."),
    ("Productividad", "La regla de los 2 minutos",
     "Si algo toma menos de 2 minutos, hazlo ya. Si es más grande, empieza solo por los primeros 2 minutos."),
    ("Productividad", "Una sola tarea",
     "Saltar entre tareas tiene un costo: el cerebro tarda en volver a concentrarse. Termina una antes de abrir otra."),
]

# (pregunta, opciones, índice correcto, explicación)
PREGUNTAS = [
    ("¿Qué pasa con un hábito si fallas un solo día?", ["Se pierde todo el avance", "Casi no afecta; lo importante es no fallar dos seguidos", "Hay que empezar a contar de nuevo los 21 días"], 1,
     "Faltar un día casi no cambia nada. El problema es convertirlo en costumbre."),
    ("¿Cuál es una «intención de implementación»?", ["«Voy a hacer más ejercicio»", "«Si son las 7 pm, entonces salgo a correr 15 min»", "«Este año seré más sano»"], 1,
     "Tiene un momento concreto (si…) y una acción concreta (entonces…)."),
    ("¿Cuánto tardó en promedio un hábito en volverse automático en el estudio de Lally?", ["7 días", "21 días", "Unos 66 días"], 2,
     "El promedio fue de unos 66 días, con mucha diferencia entre personas."),
    ("¿Qué técnica de estudio suele fijar más lo aprendido?", ["Releer el texto", "Subrayar con colores", "Tratar de recordarlo sin mirar"], 2,
     "La práctica de recuperación (recordar sin mirar) es de las más efectivas."),
    ("¿Qué es la práctica espaciada?", ["Estudiar todo la noche anterior", "Repartir el estudio en varios días", "Estudiar con música"], 1,
     "Repartir las sesiones en días distintos ayuda a recordar por más tiempo."),
    ("¿Cuánto dura un bloque Pomodoro clásico?", ["10 minutos", "25 minutos", "60 minutos"], 1,
     "25 minutos de trabajo y 5 de descanso."),
    ("Si algo te toma menos de 2 minutos, la regla dice…", ["Anótalo para después", "Hazlo ahora", "Delégalo"], 1,
     "Si es tan corto, anotarlo cuesta más que hacerlo."),
    ("¿Qué significa «págate primero»?", ["Darte un gusto apenas cobras", "Separar el ahorro antes de gastar", "Pagar primero las deudas grandes"], 1,
     "El ahorro sale primero; se gasta lo que queda."),
    ("En la regla 50/30/20, ¿a qué va el 20 %?", ["A gustos", "A necesidades", "A ahorro o deudas"], 2,
     "50 % necesidades, 30 % gustos y 20 % ahorro o deudas."),
    ("¿Qué indicador conviene mirar para comparar créditos en Perú?", ["La TEA solamente", "La TCEA", "La cuota mensual más baja"], 1,
     "La TCEA incluye intereses, comisiones y seguros."),
    ("¿Qué es el costo de oportunidad?", ["El precio que pagas", "Lo mejor que dejas de hacer al elegir algo", "Un gasto inesperado"], 1,
     "Es el valor de la mejor alternativa a la que renuncias."),
    ("Si la inflación es 4 % y tu ahorro gana 1 %, tu poder de compra…", ["Sube", "Baja", "Se mantiene igual"], 1,
     "Ganas menos de lo que suben los precios, así que compras menos."),
    ("Que el helado y los ahogamientos suban juntos en verano demuestra que…", ["El helado causa ahogamientos", "Hay correlación, no necesariamente causalidad", "Los ahogamientos causan venta de helado"], 1,
     "Ambos suben por un tercer factor: el calor."),
    ("En econometría, ¿qué mide el R² de una regresión?", ["Si el modelo es causal", "La parte de la variación de Y que explica el modelo", "El error de cada observación"], 1,
     "Va de 0 a 1 y no dice nada sobre causalidad."),
    ("¿Qué problema aparece cuando dos variables explicativas están muy correlacionadas entre sí?", ["Heterocedasticidad", "Multicolinealidad", "Autocorrelación"], 1,
     "La multicolinealidad infla los errores estándar de los coeficientes."),
    ("Si la varianza del error cambia según el valor de X, hay…", ["Heterocedasticidad", "Normalidad", "Estacionariedad"], 0,
     "Se corrige, por ejemplo, con errores estándar robustos."),
    ("Un p-valor de 0,03 con un nivel de 5 % significa que…", ["Se rechaza la hipótesis nula", "No se rechaza la hipótesis nula", "La hipótesis nula es verdadera"], 0,
     "0,03 es menor que 0,05, así que se rechaza H0 a ese nivel."),
    ("Si el sol peruano se deprecia frente al dólar, las importaciones en soles…", ["Se abaratan", "Se encarecen", "No cambian"], 1,
     "Necesitas más soles para pagar el mismo precio en dólares."),
    ("¿Qué es el interés compuesto?", ["Interés solo sobre el capital inicial", "Interés que también se gana sobre intereses anteriores", "Un interés que cobra el banco por mora"], 1,
     "Por eso el ahorro crece más rápido con el tiempo."),
    ("¿Para cuántos meses de gastos se suele recomendar un fondo de emergencia?", ["1 semana", "3 a 6 meses", "5 años"], 1,
     "Lo suficiente para cubrir imprevistos sin endeudarte."),
    ("La regla 20-20-20 sirve para…", ["Ahorrar", "Descansar la vista frente a la pantalla", "Planificar la semana"], 1,
     "Cada 20 minutos, mira lejos 20 segundos."),
    ("¿Por qué conviene dejar el celular fuera de la cama?", ["Para que no se caliente", "Porque las pantallas retrasan el sueño", "Para ahorrar batería"], 1,
     "La luz y el contenido estimulante retrasan el sueño."),
    ("«Comer la rana» significa…", ["Empezar por la tarea más difícil", "Hacer primero lo más fácil", "Tomar descansos largos"], 0,
     "Lo difícil primero, cuando tienes más energía."),
    ("¿Qué pasa al saltar entre muchas tareas a la vez?", ["Rindes más", "Pierdes tiempo al volver a concentrarte", "No pasa nada"], 1,
     "Cada cambio tiene un costo de concentración."),
    ("La técnica Feynman consiste en…", ["Explicar el tema con palabras simples", "Leer en voz alta", "Hacer mapas de colores"], 0,
     "Si no lo puedes explicar simple, todavía no lo dominas."),
    ("¿Qué es mejor para un examen de ejercicios variados?", ["Practicar un solo tipo por día", "Mezclar distintos tipos de ejercicios", "Solo leer la teoría"], 1,
     "Intercalar te entrena a reconocer qué método usar."),
    ("La versión mínima de un hábito sirve para…", ["Hacer trampa", "No romper la cadena en días difíciles", "Ganar más puntos"], 1,
     "Hacer poco es mucho mejor que no hacer nada."),
    ("¿Cuál es un gasto hormiga?", ["El alquiler", "Un snack diario", "La matrícula"], 1,
     "Gastos pequeños y frecuentes que se acumulan."),
    ("Si un bono paga más intereses porque es más riesgoso, eso refleja…", ["La prima por riesgo", "La inflación", "La liquidez"], 0,
     "Más riesgo se compensa con más rendimiento esperado."),
    ("¿Qué mide el PBI?", ["El dinero que tiene el gobierno", "El valor de los bienes y servicios finales producidos en un periodo", "Las exportaciones de un país"], 1,
     "Producto Bruto Interno: lo que produce la economía en un periodo."),
    ("Si el BCRP sube la tasa de referencia, normalmente busca…", ["Subir la inflación", "Bajar la inflación", "Devaluar la moneda"], 1,
     "Encarecer el crédito enfría la demanda y la inflación."),
    ("Escribir lo que sientes ayuda a…", ["Aumentar la emoción", "Bajar la intensidad de la emoción", "Nada"], 1,
     "Ponerle nombre a la emoción ayuda a regularla."),
    ("La ley de rendimientos decrecientes dice que…", ["Cada hora extra rinde más", "Cada unidad extra de esfuerzo rinde un poco menos", "El rendimiento es siempre igual"], 1,
     "Por eso conviene descansar y repartir el estudio."),
    ("En una regresión, un coeficiente β₁ = 2 significa que…", ["Y sube 2 unidades cuando X sube 1, manteniendo lo demás", "X sube 2 cuando Y sube 1", "El modelo explica el 2 %"], 0,
     "Es el efecto marginal de X sobre Y, con lo demás constante."),
    ("¿Qué es la diversificación?", ["Poner todo en una sola inversión", "Repartir el dinero en varias inversiones para bajar el riesgo", "Ahorrar en dólares"], 1,
     "No poner todos los huevos en la misma canasta."),
    ("Engancharle un hábito nuevo a uno que ya tienes se llama…", ["Apilar hábitos", "Racha", "Procrastinar"], 0,
     "«Después de X, hago Y»."),
]


def _semilla(dia: date, extra: str = "") -> random.Random:
    return random.Random(f"orga-{dia.isoformat()}-{extra}")


def pildora(dia: date) -> dict:
    i = (dia.toordinal() * 7) % len(PILDORAS)
    tema, titulo, texto = PILDORAS[i]
    return {"tema": tema, "titulo": titulo, "texto": texto}


def cuestionario(dia: date, n: int = 5) -> list[dict]:
    """5 preguntas del día. Las opciones salen en el orden original (la respuesta se valida en el servidor)."""
    idx = _semilla(dia, "quiz").sample(range(len(PREGUNTAS)), n)
    return [{"n": k, "pregunta": PREGUNTAS[i][0], "opciones": PREGUNTAS[i][1], "_i": i} for k, i in enumerate(idx)]


def corregir(dia: date, respuestas: list) -> list[dict]:
    salida = []
    for p, r in zip(cuestionario(dia), list(respuestas) + [None] * 5):
        _, opciones, correcta, explicacion = PREGUNTAS[p["_i"]]
        try:
            elegida = int(r)
        except (TypeError, ValueError):
            elegida = -1
        salida.append({"n": p["n"], "elegida": elegida, "correcta": correcta, "ok": elegida == correcta, "explicacion": explicacion})
    return salida
