# Bitsler Betbot Dice — Standalone

Bot automatizado para o jogo **Dice** do Bitsler, distribuído como userscript para Tampermonkey. Roda inteiramente no seu browser, sem servidores externos, sem cadastro e sem compartilhar suas credenciais com ninguém.

---

## Como funciona

O bot injeta uma interface flutuante diretamente na página do Bitsler. Ao iniciar, ele abre múltiplos **workers** (corrotinas assíncronas) que fazem apostas em paralelo na API do Dice usando a sua sessão de browser já ativa.

### Fluxo de uma aposta

1. Cada worker lê a configuração atual (moeda, valor, chance, direção).
2. Monta o corpo da requisição com seus parâmetros e o `access_token` detectado automaticamente.
3. Envia `POST /api/bet-dice` direto para o Bitsler.
4. Recebe o resultado, atualiza o contador de bets e exibe o número sorteado.
5. Se o resultado estiver dentro do **intervalo-alvo** configurado, registra como **hit** e pode parar automaticamente.

### Detecção automática de token

O script detecta o `access_token` da sua conta de três formas, sem que você precise fazer nada manualmente:

| Fonte | Quando ocorre |
|---|---|
| **✓ auto** | Sessão já presente no Vue store ou localStorage do Bitsler |
| **✓ capturado** | Interceptado de uma requisição `fetch`/`XHR` feita pelo próprio site |
| **✓ manual** | Você colou o token diretamente no campo da aba Token |

A verificação acontece automaticamente a cada 1,5 segundos. O badge na aba **Token** mostra o status em tempo real.

---

## Por que é seguro de usar

- **Nenhum dado seu sai do Bitsler.** Todas as requisições do bot vão exclusivamente para `www.bitsler.com`. Não existe nenhum servidor intermediário, tracker ou telemetria.
- **O token não é armazenado.** O `access_token` é mantido apenas em memória enquanto a página está aberta. O `localStorage` guarda somente preferências de interface (moeda, valor, workers, posição do widget) — nunca credenciais.
- **Código aberto e auditável.** O arquivo `.user.js` é JavaScript legível, sem ofuscação. Você (ou qualquer pessoa) pode revisar cada linha antes de instalar.
- **`@grant none`** — o script roda no contexto da própria página do Bitsler, sem permissões especiais de extensão. Ele não pode acessar outras abas, outros sites ou o sistema de arquivos.
- **Sem dependências externas de código.** A única requisição externa é o carregamento da fonte tipográfica via Google Fonts — apenas CSS visual, sem envio de dados.

---

## Instalação

### Pré-requisitos

- Browser com suporte a extensões (Chrome, Firefox, Edge, Brave…)
- Extensão **Tampermonkey** instalada ([chrome.google.com/webstore](https://chrome.google.com/webstore) ou [addons.mozilla.org](https://addons.mozilla.org))
- Conta ativa no [Bitsler](https://www.bitsler.com)

### Passo a passo

1. Abra o Tampermonkey e clique em **Criar novo script** (ícone `+`).
2. Apague todo o conteúdo padrão que aparecer.
3. Cole o conteúdo completo do arquivo `standalone-betbot.user.js`.
4. Salve com **Ctrl + S** (ou botão Salvar).
5. Acesse [www.bitsler.com](https://www.bitsler.com) e faça login normalmente.
6. O widget do bot aparecerá no canto inferior direito da tela.

> **Nenhuma configuração adicional é necessária.** O token é detectado automaticamente assim que a página carrega.

---

## Interface

O widget é composto por três abas acessíveis pelo ícone na barra inferior:

| Aba | Função |
|---|---|
| 🔒 **Token** | Status da autenticação. Mostra de onde o token foi obtido. Permite escanear manualmente ou digitar o token se necessário. |
| 🎲 **Aposta** | Configurações: moeda, valor, chance %, direção (Under/Over), quantidade de workers, formato de cópia dos hits, máximo de hits, parar ao acertar e troca de seed. |
| 🎯 **Hits** | Lista de todos os resultados que bateram no intervalo-alvo, com ID da aposta (link direto), número sorteado e horário. Botões para copiar e enviar ao chat. |

### Intervalo-alvo

No painel principal (visível sem abrir as abas) há um campo de texto para definir quais números constituem um "hit". Aceita vários formatos:

```
47.00-48.00          → todos os valores entre 47.00 e 48.00
[10.10] [10.50]      → exatamente 10.10 e 10.50
12.xx                → todos entre 12.00 e 12.99
10.10 a 10.50        → intervalo por extenso
```

---

## Recomendações de Workers

Workers são apostas rodando em paralelo. Mais workers = mais apostas por segundo, mas há limites práticos.

### Guia rápido

| Situação | Workers recomendados |
|---|---|
| Teste / familiarização | **1 – 3** |
| Uso geral, conexão estável | **5 – 10** |
| Máxima velocidade, boa conexão | **15 – 30** |
| Hardware fraco ou conexão instável | **3 – 5** |

### O que considerar

- **Latência da sua conexão** é o principal gargalo. Com ping alto para os servidores do Bitsler, cada aposta demora mais e adicionar workers ajuda pouco acima de certo ponto.
- **Rate limit da API.** O Bitsler pode rejeitar requisições excessivamente rápidas com erros `429` ou similares. Se o campo de erro começar a mostrar mensagens repetidas, reduza os workers.
- **CPU / memória do browser.** Cada worker é uma corrotina leve, mas muitos workers em simultâneo podem aquecer abas mais antigas de browser.
- **Delay entre apostas.** O campo `Delay (ms)` na aba Aposta adiciona uma pausa entre cada aposta de cada worker. Para velocidade máxima, deixe em `0`. Se houver erros de rate limit, experimente `100–300ms`.
- **Regra prática:** comece com **5 workers**, observe o campo de bets/s no widget e vá aumentando gradualmente até perceber que o número para de subir — esse é o ponto de saturação da sua conexão.

### Exemplo de cálculo

Com **10 workers** e latência média de **80ms** por requisição:
- Cada worker faz ~12 apostas/s
- Total: ~120 apostas/s

Com **30 workers** e mesma latência, o ganho é marginal porque o gargalo passa a ser a banda/CPU, não a quantidade de workers.

---

## Solução de problemas

| Sintoma | Causa provável | Solução |
|---|---|---|
| Badge `✗ sem token` após carregar a página | Sessão não identificada ainda | Aguarde ~3s ou clique em **🔄 Escanear** |
| Badge `✗ sem token` persistente | Não está logado no Bitsler | Faça login e recarregue a página |
| Erros repetidos no bot | Rate limit ou sessão expirada | Reduza workers; recarregue e faça login novamente |
| Widget não aparece | Conflito com outra extensão | Desative outras extensões e recarregue |
| Bot para sozinho antes do limite | `Parar ao acertar` está ativo | Desmarque a opção na aba Aposta |
