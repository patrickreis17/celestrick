window.CELESTRICK_TIPS = {
  "intro": "Quem mais consome depende da potência e do tempo de uso. Compare estimativas dos seus aparelhos, sem adivinhar sua conta.",
  "formula": "kWh = potência (W) × horas por dia × dias de uso ÷ 1.000",
  "estimateNote": "Valores ilustrativos. Ajuste a potência e a rotina ao seu aparelho. Geladeiras e aparelhos com potência variável devem usar o consumo da etiqueta ou uma medição como referência. O custo usa a tarifa informada por você e não inclui taxas adicionais.",
  "cards": [
    {
      "id": "banho",
      "icon": "droplets",
      "title": "Banho curto, diferença real",
      "tag": "Alta potência",
      "text": "O chuveiro concentra muita potência em poucos minutos. Reduzir o tempo de banho diminui o consumo; ajuste a temperatura conforme as instruções do fabricante.",
      "source": "celesc"
    },
    {
      "id": "clima",
      "icon": "wind",
      "title": "Climatize sem desperdício",
      "tag": "Tempo de uso importa",
      "text": "Mantenha portas e janelas fechadas com o ar-condicionado ligado. Quando o conforto permitir, o ventilador pode ser uma alternativa de menor consumo.",
      "source": "celesc"
    },
    {
      "id": "geladeira",
      "icon": "refrigerator",
      "title": "Geladeira merece atenção",
      "tag": "Consulte a etiqueta",
      "text": "Confira a vedação e deixe espaço para ventilação conforme o manual. Para estimar o gasto, prefira o kWh/mês da etiqueta; o motor não trabalha sempre na mesma potência.",
      "source": "inmetro"
    },
    {
      "id": "luz",
      "icon": "lightbulb",
      "title": "Mais luz com menos energia",
      "tag": "Uso eficiente",
      "text": "Compare lâmpadas pela iluminação que entregam. Modelos LED eficientes podem consumir menos para iluminar o mesmo ambiente. Apague a luz ao sair.",
      "source": "cemigDicas"
    },
    {
      "id": "espera",
      "icon": "power",
      "title": "Atenção ao modo de espera",
      "tag": "Pequenos gastos se somam",
      "text": "Alguns eletrônicos continuam consumindo em espera. Desligue os que não precisam ficar ativos, respeitando o manual e a função de cada aparelho.",
      "source": "celesc"
    },
    {
      "id": "comparar",
      "icon": "calculator",
      "title": "Compare potência e tempo",
      "tag": "Faça sua simulação",
      "text": "Um aparelho potente usado por poucos minutos pode gastar menos no mês que outro ligado por muitas horas. Preencha o simulador com sua rotina.",
      "source": "cemigCalculo"
    }
  ],
  "examples": [
    {"name":"Chuveiro", "watts":5500, "hoursPerDay":0.5, "days":30, "monthlyKwh":82.5},
    {"name":"Ventilador", "watts":70, "hoursPerDay":8, "days":30, "monthlyKwh":16.8},
    {"name":"Televisão", "watts":100, "hoursPerDay":4, "days":30, "monthlyKwh":12},
    {"name":"Roteador", "watts":10, "hoursPerDay":24, "days":30, "monthlyKwh":7.2},
    {"name":"Lâmpada LED", "watts":9, "hoursPerDay":5, "days":30, "monthlyKwh":1.35}
  ],
  "examplesNote": "Os números são cenários de simulação escolhidos para explicar a fórmula, não potências medidas ou médias garantidas dos produtos.",
  "sources": {
    "celesc": {"name":"Celesc — dicas de economia", "url":"https://www.celesc.com.br/listagem-noticias/verao-comeca-neste-domingo-21-e-celesc-reforca-dicas-para-economizar-energia"},
    "inmetro": {"name":"Inmetro — uso eficiente da geladeira", "url":"https://www.gov.br/inmetro/pt-br/centrais-de-conteudo/noticias/2026/inmetro-alerta-cuidados-com-a-geladeira-ajudam-a-reduzir-o-consumo-de-energia"},
    "cemigDicas": {"name":"Cemig — consumo de eletrodomésticos e iluminação", "url":"https://www.cemig.com.br/noticia/dicas-e-orientacoes/confira-como-pequenas-mudancas-podem-reduzir-o-valor-da-conta-de-luz/"},
    "cemigCalculo": {"name":"Cemig — cálculo de consumo", "url":"https://www.cemig.com.br/faturas/entenda-sua-conta/"}
  }
}
;
