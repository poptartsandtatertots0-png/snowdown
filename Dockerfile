# SNOWDOWN — pure-Ruby stdlib server, no gems required.
FROM ruby:3.3-slim
WORKDIR /app
COPY server ./server
COPY client ./client
ENV PORT=8080
EXPOSE 8080
CMD ["ruby", "server/server.rb"]
