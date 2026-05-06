import wikipediaapi

from langchain_community.tools import WikipediaQueryRun
from langchain_community.utilities import WikipediaAPIWrapper

import os
from pydantic import SecretStr
from langchain_mistralai import ChatMistralAI

# Get key from environment
raw_key = os.getenv("mistral")
mis_key = SecretStr(raw_key) if raw_key else None

from langchain_mistralai import ChatMistralAI
llm = ChatMistralAI(model_name = "mistral-small-lateset", api_key = mis_key, temperature = 0.7)

custom_client = wikipediaapi.Wikipedia(language='en', extract_format=wikipediaapi.ExtractFormat.WIKI, user_agent="Taqdeemati-Bot/1.0 (https://yourapp.com)")
wiki = WikipediaQueryRun(api_wrapper = WikipediaAPIWrapper(wiki_client=custom_client,top_k_results=1, doc_content_chars_max=1000))

from langchain.tools import tool    
tool = [wiki]

from langchain_classic.memory import ConversationBufferMemory
memory = ConversationBufferMemory()

from langchain_classic.agents import AgentType, initialize_agent
agent = initialize_agent(
    llm = llm,
    memory = memory,
    tools = tool,
    agent = AgentType.CHAT_CONVERSATIONAL_REACT_DESCRIPTION,
    handle_parsing_errors = True,
    verbose = True
)