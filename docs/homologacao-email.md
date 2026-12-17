# Ensaio isolado do NexoPlan com Brevo

Esta revisão é empilhada sobre a confirmação por clique (#58). Não integra nem
publica os PRs anteriores. O deploy automático deste rascunho está desativado.

1. Confirme que o deploy escolhido pertence ao projeto exclusivo de
   homologação, tem proteção de acesso ativa e não usa domínios de produção.
   Mantenha o cadastro e reenvio pausados até validar todos os itens abaixo.
2. No ambiente **Preview** desse projeto, configure a conexão do banco
   isolado de homologação usando papel restrito àquele banco (sem privilégios
   administrativos). A configuração não executa migrações. Confirme a
   identidade do banco, o esquema necessário e a ausência de dados reais
   antes de iniciar, sem expor a conexão.
3. Ainda em **Preview**, configure `HOMOLOG_EMAIL_MODE=true`,
   `HOMOLOG_EMAIL_RECIPIENT` (uma única caixa já autorizada),
   `MAIL_FROM` verificado, `BREVO_API_KEY` restrita ao e-mail transacional e
   `PUBLIC_APP_URL` e `FRONTEND_URL` com a mesma origem HTTPS do Preview.
   A origem precisa corresponder a `VERCEL_URL` ou `VERCEL_BRANCH_URL` e nunca
   ao site de produção. Não sobrescreva a API oficial do Brevo. Se uma
   configuração obrigatória faltar, o cadastro e o reenvio ficam pausados.
4. Depois de conferir os alvos, libere com `REGISTRATION_PAUSED=false`, só
   em Preview. Não permita acesso público para executar o teste.
   Use uma conta sintética para checar que abrir o link não ativa a conta,
   a conta não permite entrada antes de o titular definir a senha e confirmar,
   e que a entrada com essa senha funciona depois e o link não pode ser reutilizado. Não registre o token nem a
   URL completa. Pause novamente ao encerrar o ensaio.

As verificações automatizadas usam remetente e destinatários fictícios, banco
PostgreSQL descartável e um servidor local no lugar do Brevo. Elas não
substituem o ensaio real de entrega para a caixa autorizada.

### Critérios antes de liberar o ensaio real

- Confirme no Neon a identidade do projeto, branch e banco; uma resposta HTTP
  de saúde não comprova acesso ao PostgreSQL. Confira a estrutura de `users`,
  `tasks`, `auth_rate_limit` e `email_verifications` e que não há dados reais.
- Confira o login efetivo que o Preview usa, sem recuperar nem divulgar a URL
  de conexão. O papel de runtime não deve ser proprietário das tabelas, ter
  privilégios administrativos ou herdar um papel administrativo. Separe o
  papel de migração; valide leitura e escrita necessárias e ausência de
  privilégios de DDL em ambiente descartável.
- Confirme que a credencial Brevo é exclusiva para o ensaio e documente o
  escopo de envio disponível na conta. Aceitação HTTP do provedor não é prova
  de entrega. Só registre sucesso após a mensagem aparecer na caixa de teste
  autorizada. Não ative a prévia ou faça envios apenas por haver variáveis
  cadastradas.
