# Blueprint CMED: arquivos para hospedagem

Esta pasta tem o site inteiro. Para publicar, copie os quatro arquivos para uma pasta do servidor, por exemplo `/blueprint/`. Depois ponha o link na home page do colegiado.

| Arquivo | O que é |
| --- | --- |
| `index.html` | O site completo, com CSS, JavaScript, logo e os leitores de PDF, DOCX e Markdown embutidos. Tem cerca de 2,2 MB. |
| `favicon.png` | Ícone da aba do navegador. |
| `apple-touch-icon.png` | Ícone usado quando alguém salva o site na tela inicial do celular. |
| `logo-medicina-univasf.png` | Logo em 512 px, para usar no link da home page. |

## Requisitos do servidor

- Qualquer servidor de arquivos estáticos serve: Apache, Nginx, o servidor da universidade, GitHub Pages ou Netlify. Não há banco de dados nem PHP.
- Use HTTPS. A IA no computador do usuário (WebGPU) só funciona em página segura.
- Abrir o `index.html` direto do disco também funciona para testar.

## O que depende da internet

- As fontes Onest e Source Serif 4 vêm do Google Fonts. Sem internet, a página usa a fonte do sistema.
- A **IA online** envia o texto ao serviço gratuito Pollinations.ai (`text.pollinations.ai`). Isso só acontece depois que o visitante marca a autorização na janela que aparece. Se o serviço mudar ou sair do ar, só essa função para; o resto do site continua funcionando.
- A **IA no computador** baixa a biblioteca WebLLM do jsDelivr e o modelo Qwen do Hugging Face no primeiro uso. Ela precisa de Chrome ou Edge com placa de vídeo.
- Se o servidor tiver Content-Security-Policy, libere estes endereços: `fonts.googleapis.com`, `fonts.gstatic.com`, `cdn.jsdelivr.net`, `text.pollinations.ai`, `huggingface.co`, `raw.githubusercontent.com` e `*.hf.co`. Também libere `blob:` em `script-src`.

## Dados

O rascunho fica salvo só no navegador de quem preenche (localStorage), e nada vai para o servidor do site. Quem trocar de computador ou limpar o navegador perde o rascunho. Para guardar o trabalho, use "Baixar .md" ou "Baixar para Word".

## Para desligar a IA

No `index.html`, procure `const AI=true;` e troque por `const AI=false;`.
