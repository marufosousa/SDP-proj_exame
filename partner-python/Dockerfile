FROM python:3.12-alpine
WORKDIR /service
COPY banks.json service.py ./
EXPOSE 8444
CMD ["python","-u","service.py"]
